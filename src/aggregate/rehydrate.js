import { SNAPSHOT_PREFIX, CHANGE_PREFIX } from '../utils/version';

export const loadAggregate = async ({ aggregate, aggregateId, connector, beforeChangeSk }) => {
  const snapshotQueryParams = beforeChangeSk
    ? {
      KeyConditionExpression: 'pk = :pk AND sk < :sk',
      ExpressionAttributeValues: {
        ':pk': aggregateId,
        ':sk': `${SNAPSHOT_PREFIX}|${beforeChangeSk}`,
      },
      ScanIndexForward: false,
      Limit: 1,
      ConsistentRead: true,
    }
    : {
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: {
        ':pk': aggregateId,
        ':prefix': `${SNAPSHOT_PREFIX}|`,
      },
      ScanIndexForward: false,
      Limit: 1,
      ConsistentRead: true,
    };

  const snapshotResult = await connector.query(snapshotQueryParams);

  const snapshotRecord = snapshotResult.length ? snapshotResult[0] : undefined;
  const baseVersion = snapshotRecord ? snapshotRecord.version : 0;
  const baseState = snapshotRecord ? snapshotRecord.state : { ...aggregate.initialState };
  const lastChangeSk = snapshotRecord ? snapshotRecord.lastChangeSk : undefined;

  const changeQueryParams = lastChangeSk
    ? {
      KeyConditionExpression: 'pk = :pk AND sk > :sk',
      ExpressionAttributeValues: {
        ':pk': aggregateId,
        ':sk': lastChangeSk,
      },
      ConsistentRead: true,
    }
    : {
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: {
        ':pk': aggregateId,
        ':prefix': `${CHANGE_PREFIX}|`,
      },
      ConsistentRead: true,
    };

  const changeRecords = await connector.query(changeQueryParams);

  const state = aggregate.applyChanges(baseState, changeRecords);
  const version = baseVersion + changeRecords.length;

  return {
    state,
    version,
    changes: changeRecords,
    snapshot: snapshotRecord,
  };
};
