import { v4 as uuidv4 } from 'uuid';

import { loadAggregate } from './rehydrate';
import { buildTransactWriteParams } from './persist';
import { toChangeRecord } from '../utils/keys';

const isVersionConflict = (err) => {
  if (err.name !== 'TransactionCanceledException') return false;
  const reasons = err.CancellationReasons || [];
  return reasons.some((r) => r.Code === 'ConditionalCheckFailed');
};

export const executeCommand = async ({
  aggregate,
  aggregateId,
  command,
  connector,
  tableName = process.env.ENTITY_TABLE_NAME,
  context = {},
  toHeadItem = () => ({}),
  maxRetries = 3,
}) => {
  let attempts = 0;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { state, version } = await loadAggregate({ aggregate, aggregateId, connector });

    const handler = aggregate.commands[command.type];
    if (!handler) {
      throw new Error(`Unknown command type: ${command.type}`);
    }

    const changeData = handler(state, command, context);
    const eventTimestamp = Date.now();
    const receivedTimestamp = eventTimestamp;
    const uuid = uuidv4();

    const changeRecord = toChangeRecord({
      aggregateId,
      eventTimestamp,
      receivedTimestamp,
      uuid,
      commands: changeData.commands,
      eventType: command.type,
      ttl: aggregate.ttl,
    });

    const newState = aggregate.applyChange(state, changeRecord);
    const headItem = toHeadItem(newState);

    const params = buildTransactWriteParams({
      aggregate,
      aggregateId,
      currentVersion: version,
      changeRecord,
      newState,
      tableName,
      headItem,
    });

    try {
      await connector.transactWrite(params);
      return {
        state: newState,
        version: version + 1,
        changeRecord,
      };
    } catch (err) {
      attempts += 1;
      if (!isVersionConflict(err) || attempts >= maxRetries) {
        throw err;
      }
    }
  }
};
