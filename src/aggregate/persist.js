import { updateExpression } from 'aws-lambda-stream/sinks/dynamodb';

import { toSnapshotRecord } from '../utils/keys';

export const buildTransactWriteParams = ({
  aggregate,
  aggregateId,
  currentVersion,
  changeRecord,
  newState,
  tableName,
  headItem = {},
}) => {
  const newVersion = currentVersion + 1;

  const headFields = {
    discriminator: aggregate.entityName,
    version: newVersion,
    ...headItem,
  };

  const expr = updateExpression(headFields);

  const { ReturnValues, ...updateExpr } = expr;

  const conditionExpression = currentVersion === 0
    ? 'attribute_not_exists(pk)'
    : 'version = :expectedVersion';

  const conditionValues = currentVersion === 0
    ? {}
    : { ':expectedVersion': currentVersion };

  const headUpdate = {
    Update: {
      TableName: tableName,
      Key: { pk: aggregateId, sk: aggregate.entityName },
      ...updateExpr,
      ConditionExpression: conditionExpression,
      ExpressionAttributeValues: {
        ...updateExpr.ExpressionAttributeValues,
        ...conditionValues,
      },
    },
  };

  const changePut = {
    Put: {
      TableName: tableName,
      Item: changeRecord,
      ConditionExpression: 'attribute_not_exists(pk)',
    },
  };

  const items = [headUpdate, changePut];

  if (aggregate.snapshot && aggregate.snapshot.frequency && newVersion % aggregate.snapshot.frequency === 0) {
    const snapshotItem = toSnapshotRecord({
      aggregateId,
      version: newVersion,
      lastChangeSk: changeRecord.sk,
      state: newState,
      ttl: aggregate.ttl,
    });

    items.push({
      Put: {
        TableName: tableName,
        Item: snapshotItem,
      },
    });
  }

  return { TransactItems: items };
};
