import 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';

import { defineAggregate } from '../../../src/aggregate/define';
import { loadAggregate } from '../../../src/aggregate/rehydrate';

describe('aggregate/rehydrate.js', () => {
  const aggregate = defineAggregate({
    entityName: 'order',
    initialState: { status: '', count: 0 },
    snapshot: { frequency: 5 },
  });

  it('should load from empty state (no snapshot, no changes)', async () => {
    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([])
        .onSecondCall().resolves([]),
    };

    const result = await loadAggregate({
      aggregate,
      aggregateId: 'order-123',
      connector,
    });

    expect(result.state).to.deep.equal({ status: '', count: 0 });
    expect(result.version).to.equal(0);
    expect(result.changes).to.deep.equal([]);
    expect(result.snapshot).to.be.undefined;

    expect(connector.query).to.have.been.calledTwice;
    expect(connector.query.firstCall.args[0]).to.deep.equal({
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': 'order-123', ':prefix': 'snapshot|' },
      ScanIndexForward: false,
      Limit: 1,
      ConsistentRead: true,
    });
    expect(connector.query.secondCall.args[0]).to.deep.equal({
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': 'order-123', ':prefix': 'change|' },
      ConsistentRead: true,
    });
  });

  it('should load from changes only (no snapshot)', async () => {
    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([])
        .onSecondCall().resolves([
          {
            pk: 'order-123',
            sk: 'change|1709568000000|001709568001000|uuid-1',
            commands: [{ command: 'set', arguments: { status: 'created' } }],
          },
          {
            pk: 'order-123',
            sk: 'change|1709568002000|001709568003000|uuid-2',
            commands: [{ command: 'increment', arguments: { field: 'count', value: 1 } }],
          },
        ]),
    };

    const result = await loadAggregate({
      aggregate,
      aggregateId: 'order-123',
      connector,
    });

    expect(result.state).to.deep.equal({ status: 'created', count: 1 });
    expect(result.version).to.equal(2);
    expect(result.changes).to.have.lengthOf(2);
  });

  it('should load from snapshot + subsequent changes', async () => {
    const lastChangeSk = 'change|1709568004000|001709568005000|uuid-5';
    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([{
          pk: 'order-123',
          sk: `snapshot|${lastChangeSk}`,
          version: 5,
          lastChangeSk,
          state: { status: 'processing', count: 3 },
        }])
        .onSecondCall().resolves([
          {
            pk: 'order-123',
            sk: 'change|1709568006000|001709568007000|uuid-6',
            commands: [{ command: 'set', arguments: { status: 'shipped' } }],
          },
        ]),
    };

    const result = await loadAggregate({
      aggregate,
      aggregateId: 'order-123',
      connector,
    });

    expect(result.state).to.deep.equal({ status: 'shipped', count: 3 });
    expect(result.version).to.equal(6);
    expect(result.changes).to.have.lengthOf(1);
    expect(result.snapshot).to.deep.include({ version: 5 });

    expect(connector.query.secondCall.args[0]).to.deep.equal({
      KeyConditionExpression: 'pk = :pk AND sk > :sk',
      ExpressionAttributeValues: { ':pk': 'order-123', ':sk': lastChangeSk },
      ConsistentRead: true,
    });
  });

  it('should load from snapshot with no subsequent changes', async () => {
    const lastChangeSk = 'change|1709568010000|001709568011000|uuid-10';
    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([{
          pk: 'order-123',
          sk: `snapshot|${lastChangeSk}`,
          version: 10,
          lastChangeSk,
          state: { status: 'complete', count: 10 },
        }])
        .onSecondCall().resolves([]),
    };

    const result = await loadAggregate({
      aggregate,
      aggregateId: 'order-123',
      connector,
    });

    expect(result.state).to.deep.equal({ status: 'complete', count: 10 });
    expect(result.version).to.equal(10);
    expect(result.changes).to.deep.equal([]);
  });

  it('should find snapshot before incoming change when beforeChangeSk is provided', async () => {
    const incomingChangeSk = 'change|1709568003000|001709568004000|uuid-incoming';
    const snapshotLastChangeSk = 'change|1709568002000|001709568003000|uuid-2';

    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([{
          pk: 'order-123',
          sk: `snapshot|${snapshotLastChangeSk}`,
          version: 2,
          lastChangeSk: snapshotLastChangeSk,
          state: { status: 'created', count: 1 },
        }])
        .onSecondCall().resolves([]),
    };

    const result = await loadAggregate({
      aggregate,
      aggregateId: 'order-123',
      connector,
      beforeChangeSk: incomingChangeSk,
    });

    expect(result.state).to.deep.equal({ status: 'created', count: 1 });
    expect(result.version).to.equal(2);
    expect(result.snapshot).to.deep.include({ version: 2 });

    // Should query snapshots with sk < snapshot|{incomingChangeSk}
    expect(connector.query.firstCall.args[0]).to.deep.equal({
      KeyConditionExpression: 'pk = :pk AND sk < :sk',
      ExpressionAttributeValues: {
        ':pk': 'order-123',
        ':sk': `snapshot|${incomingChangeSk}`,
      },
      ScanIndexForward: false,
      Limit: 1,
      ConsistentRead: true,
    });
  });

  it('should fall back to full change query when no snapshot predates beforeChangeSk', async () => {
    const incomingChangeSk = 'change|1709568000000|001709568001000|uuid-early';

    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([]) // no snapshot before this change
        .onSecondCall().resolves([]),
    };

    const result = await loadAggregate({
      aggregate,
      aggregateId: 'order-123',
      connector,
      beforeChangeSk: incomingChangeSk,
    });

    expect(result.state).to.deep.equal({ status: '', count: 0 });
    expect(result.version).to.equal(0);
    expect(result.snapshot).to.be.undefined;

    // Should query all changes
    expect(connector.query.secondCall.args[0]).to.deep.equal({
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': 'order-123', ':prefix': 'change|' },
      ConsistentRead: true,
    });
  });
});
