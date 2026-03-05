import 'mocha';
import { expect } from 'chai';

import { defineAggregate } from '../../../src/aggregate/define';
import { buildTransactWriteParams } from '../../../src/aggregate/persist';

describe('aggregate/persist.js', () => {
  const aggregate = defineAggregate({
    entityName: 'order',
    initialState: { status: '', count: 0 },
    snapshot: { frequency: 5 },
  });

  const makeChangeRecord = (sk = 'change|1709568000000|001709568001000|uuid-1') => ({
    pk: 'order-123',
    sk,
    discriminator: 'change',
    timestamp: 1709568000000,
    insertedAt: 1709568001000,
    eventType: 'order-submitted',
    commands: [{ command: 'set', arguments: { status: 'submitted' } }],
  });

  it('should build transaction for new aggregate (version 0)', () => {
    const result = buildTransactWriteParams({
      aggregate,
      aggregateId: 'order-123',
      currentVersion: 0,
      changeRecord: makeChangeRecord(),
      newState: { status: 'submitted', count: 0 },
      tableName: 'my-table',
    });

    expect(result.TransactItems).to.have.lengthOf(2);

    // Head record update
    const head = result.TransactItems[0].Update;
    expect(head.TableName).to.equal('my-table');
    expect(head.Key).to.deep.equal({ pk: 'order-123', sk: 'order' });
    expect(head.ConditionExpression).to.equal('attribute_not_exists(pk)');
    expect(head.ExpressionAttributeValues).to.not.have.property(':expectedVersion');

    // Change record put
    const change = result.TransactItems[1].Put;
    expect(change.TableName).to.equal('my-table');
    expect(change.Item.pk).to.equal('order-123');
    expect(change.Item.discriminator).to.equal('change');
    expect(change.ConditionExpression).to.equal('attribute_not_exists(pk)');
  });

  it('should build transaction for existing aggregate with version check', () => {
    const result = buildTransactWriteParams({
      aggregate,
      aggregateId: 'order-123',
      currentVersion: 3,
      changeRecord: makeChangeRecord(),
      newState: { status: 'submitted', count: 0 },
      tableName: 'my-table',
    });

    const head = result.TransactItems[0].Update;
    expect(head.ConditionExpression).to.equal('version = :expectedVersion');
    expect(head.ExpressionAttributeValues[':expectedVersion']).to.equal(3);
  });

  it('should include snapshot when version hits frequency', () => {
    const changeSk = 'change|1709568000000|001709568001000|uuid-snap';
    const result = buildTransactWriteParams({
      aggregate,
      aggregateId: 'order-123',
      currentVersion: 4,
      changeRecord: makeChangeRecord(changeSk),
      newState: { status: 'submitted', count: 0 },
      tableName: 'my-table',
    });

    // version 4 + 1 = 5, frequency = 5 -> snapshot
    expect(result.TransactItems).to.have.lengthOf(3);
    const snap = result.TransactItems[2].Put;
    expect(snap.Item.pk).to.equal('order-123');
    expect(snap.Item.sk).to.equal(`snapshot|${changeSk}`);
    expect(snap.Item.discriminator).to.equal('snapshot');
    expect(snap.Item.version).to.equal(5);
    expect(snap.Item.lastChangeSk).to.equal(changeSk);
    expect(snap.Item.state).to.deep.equal({ status: 'submitted', count: 0 });
  });

  it('should not include snapshot when version does not hit frequency', () => {
    const result = buildTransactWriteParams({
      aggregate,
      aggregateId: 'order-123',
      currentVersion: 2,
      changeRecord: makeChangeRecord(),
      newState: { status: 'submitted', count: 0 },
      tableName: 'my-table',
    });

    // version 2 + 1 = 3, frequency = 5 -> no snapshot
    expect(result.TransactItems).to.have.lengthOf(2);
  });

  it('should include headItem fields in update expression', () => {
    const result = buildTransactWriteParams({
      aggregate,
      aggregateId: 'order-123',
      currentVersion: 0,
      changeRecord: makeChangeRecord(),
      newState: { status: 'submitted', count: 0 },
      tableName: 'my-table',
      headItem: { status: 'active' },
    });

    const head = result.TransactItems[0].Update;
    expect(head.UpdateExpression).to.include('#status');
    expect(head.ExpressionAttributeValues[':status']).to.equal('active');
  });

  it('should include ttl on snapshot when aggregate has ttl', () => {
    const aggWithTtl = defineAggregate({
      entityName: 'order',
      initialState: {},
      snapshot: { frequency: 5 },
      ttl: 9999999,
    });

    const result = buildTransactWriteParams({
      aggregate: aggWithTtl,
      aggregateId: 'order-123',
      currentVersion: 4,
      changeRecord: makeChangeRecord(),
      newState: {},
      tableName: 'my-table',
    });

    expect(result.TransactItems).to.have.lengthOf(3);
    expect(result.TransactItems[2].Put.Item.ttl).to.equal(9999999);
  });

  it('should not include snapshot without frequency config', () => {
    const aggNoSnap = defineAggregate({
      entityName: 'order',
      initialState: {},
    });

    const result = buildTransactWriteParams({
      aggregate: aggNoSnap,
      aggregateId: 'order-123',
      currentVersion: 4,
      changeRecord: makeChangeRecord(),
      newState: {},
      tableName: 'my-table',
    });

    // 1 head + 1 change, no snapshot
    expect(result.TransactItems).to.have.lengthOf(2);
  });

  it('should strip ReturnValues from update expression', () => {
    const result = buildTransactWriteParams({
      aggregate,
      aggregateId: 'order-123',
      currentVersion: 0,
      changeRecord: makeChangeRecord(),
      newState: {},
      tableName: 'my-table',
    });

    const head = result.TransactItems[0].Update;
    expect(head).to.not.have.property('ReturnValues');
  });
});
