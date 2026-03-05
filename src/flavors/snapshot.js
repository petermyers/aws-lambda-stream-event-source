import { faulty, faultyAsyncStream } from 'aws-lambda-stream/utils/faults';
import { printStartPipeline, printEndPipeline } from 'aws-lambda-stream/utils/print';
import { putDynamoDB } from 'aws-lambda-stream/sinks/dynamodb';

import { toSnapshotRecord } from '../utils/keys';
import { loadAggregate } from '../aggregate/rehydrate';
import Connector from '../connectors/dynamodb';

export const snapshot = (rule) => (s) => s
  .filter(onHeadRecordChange(rule))
  .tap(printStartPipeline)

  .filter(onSnapshotFrequency(rule))

  .map(toSnapshotRequest(rule))
  .parallel(rule.parallel || Number(process.env.PARALLEL) || 4)

  .through(putDynamoDB(rule))

  .tap(printEndPipeline);

const onHeadRecordChange = (rule) => faulty((uow) => {
  const type = uow.event.type;
  if (type !== 'INSERT' && type !== 'MODIFY') return false;
  const newImage = uow.event.raw?.new || uow.event.raw?.dynamodb?.NewImage;
  if (!newImage) return false;
  return newImage.discriminator === rule.aggregate.entityName;
});

const onSnapshotFrequency = (rule) => faulty((uow) => {
  const newImage = uow.event.raw?.new || uow.event.raw?.dynamodb?.NewImage;
  const frequency = rule.aggregate.snapshot?.frequency;
  if (!frequency) return false;
  return newImage.version !== undefined && newImage.version % frequency === 0;
});

const toSnapshotRequest = (rule) => faultyAsyncStream(async (uow) => {
  const newImage = uow.event.raw?.new || uow.event.raw?.dynamodb?.NewImage;
  const aggregateId = newImage.pk;
  const tableName = rule.tableName || process.env.ENTITY_TABLE_NAME;

  const connector = new Connector({
    pipelineId: rule.id,
    debug: rule.debug,
    tableName,
    timeout: rule.timeout,
  });

  const { state, version, changes } = await loadAggregate({
    aggregate: rule.aggregate,
    aggregateId,
    connector,
  });

  const lastChangeSk = changes.length ? changes[changes.length - 1].sk : undefined;

  const item = toSnapshotRecord({
    aggregateId,
    version,
    lastChangeSk,
    state,
    ttl: rule.aggregate.ttl,
  });

  return { ...uow, putRequest: { Item: item } };
});
