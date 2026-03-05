import { faulty, faultyAsyncStream, faultify } from 'aws-lambda-stream/utils/faults';
import { printStartPipeline, printEndPipeline } from 'aws-lambda-stream/utils/print';
import { filterOnEventType, filterOnContent } from 'aws-lambda-stream/filters/event';

import { loadAggregate } from '../aggregate/rehydrate';
import { buildTransactWriteParams } from '../aggregate/persist';
import { transactWriteDynamoDB } from '../sinks/dynamodb';
import { toChangeRecord, generateChangeId } from '../utils/keys';
import { SNAPSHOT_PREFIX } from '../utils/version';
import { defaultToAggregateId, defaultToChangeData, defaultToEventTimestamp, defaultToReceivedTimestamp } from '../utils/transform';
import Connector from '../connectors/dynamodb';

export const applyChange = (rule) => (s) => s
  .filter(onEventType(rule))
  .tap(printStartPipeline)

  .filter(onContent(rule))

  .map(toAggregateId(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .map(toChangeData(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .map(buildChangeRecord(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .map(rehydrateAndCompute(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .map(toTransactRequest(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .through(transactWriteDynamoDB(rule))

  .map(invalidateStaleSnapshots(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .tap(printEndPipeline);

const onEventType = (rule) => faulty((uow) => filterOnEventType(rule, uow));
const onContent = (rule) => faulty((uow) => filterOnContent(rule, uow));

const toAggregateId = (rule) => faultyAsyncStream(async (uow) => ({
  ...uow,
  aggregateId: await faultify(rule.toAggregateId || defaultToAggregateId)(uow, rule),
}));

const toChangeData = (rule) => faultyAsyncStream(async (uow) => ({
  ...uow,
  changeData: await faultify(rule.toChangeData || defaultToChangeData)(uow, rule),
}));

const buildChangeRecord = (rule) => faultyAsyncStream(async (uow) => {
  const toEventTs = rule.toEventTimestamp || defaultToEventTimestamp;
  const toReceivedTs = rule.toReceivedTimestamp || defaultToReceivedTimestamp;

  const eventTimestamp = await faultify(toEventTs)(uow, rule);
  const receivedTimestamp = await faultify(toReceivedTs)(uow, rule);

  const uuid = generateChangeId({
    aggregateId: uow.aggregateId,
    eventTimestamp,
    receivedTimestamp,
    commands: uow.changeData.commands,
  });

  const changeRecord = toChangeRecord({
    aggregateId: uow.aggregateId,
    eventTimestamp,
    receivedTimestamp,
    uuid,
    commands: uow.changeData.commands,
    eventType: uow.event.type,
    ttl: rule.aggregate.ttl,
  });

  return { ...uow, changeRecord };
});

const rehydrateAndCompute = (rule) => faultyAsyncStream(async (uow) => {
  const tableName = rule.tableName || process.env.ENTITY_TABLE_NAME;
  const connector = new Connector({
    pipelineId: rule.id,
    debug: rule.debug,
    tableName,
    timeout: rule.timeout,
  });

  const { state, version, changes } = await loadAggregate({
    aggregate: rule.aggregate,
    aggregateId: uow.aggregateId,
    connector,
    beforeChangeSk: uow.changeRecord.sk,
  });

  // Insert new change in sorted order among existing changes
  const allChanges = [...changes, uow.changeRecord].sort((a, b) => (a.sk < b.sk ? -1 : 1));
  const newState = rule.aggregate.applyChanges({ ...rule.aggregate.initialState }, allChanges);

  return {
    ...uow,
    aggregateState: state,
    aggregateVersion: version,
    newState,
  };
});

const invalidateStaleSnapshots = (rule) => faultyAsyncStream(async (uow) => {
  const tableName = rule.tableName || process.env.ENTITY_TABLE_NAME;
  const connector = new Connector({
    pipelineId: rule.id,
    debug: rule.debug,
    tableName,
    timeout: rule.timeout,
  });

  const staleSnapshots = await connector.query({
    KeyConditionExpression: 'pk = :pk AND sk > :afterSk',
    FilterExpression: 'begins_with(sk, :prefix)',
    ExpressionAttributeValues: {
      ':pk': uow.aggregateId,
      ':afterSk': `${SNAPSHOT_PREFIX}|${uow.changeRecord.sk}`,
      ':prefix': `${SNAPSHOT_PREFIX}|`,
    },
    ConsistentRead: true,
  });

  await Promise.all(staleSnapshots.map((snap) =>
    connector.delete({ Key: { pk: snap.pk, sk: snap.sk } })
  ));

  return uow;
});

const toTransactRequest = (rule) => faultyAsyncStream(async (uow) => {
  const tableName = rule.tableName || process.env.ENTITY_TABLE_NAME;
  const toHeadItem = rule.toHeadItem || (() => ({}));
  const headItem = await faultify(toHeadItem)(uow.newState, uow);

  const transactRequest = buildTransactWriteParams({
    aggregate: rule.aggregate,
    aggregateId: uow.aggregateId,
    currentVersion: uow.aggregateVersion,
    changeRecord: uow.changeRecord,
    newState: uow.newState,
    tableName,
    headItem,
  });
  return { ...uow, transactRequest };
});
