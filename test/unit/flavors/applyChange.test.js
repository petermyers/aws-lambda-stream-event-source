import 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';
import { DynamoDBDocumentClient, TransactWriteCommand, QueryCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import _ from 'highland';
import { debug } from 'aws-lambda-stream/utils/print';
import BaseConnector from 'aws-lambda-stream/connectors/dynamodb';

import { applyChange } from '../../../src/flavors/applyChange';
import { defineAggregate } from '../../../src/aggregate/define';

describe('flavors/applyChange.js', () => {
  let mockDdb;

  const aggregate = defineAggregate({
    entityName: 'order',
    initialState: { status: '', count: 0 },
    snapshot: { frequency: 5 },
  });

  const makeUow = (overrides = {}) => ({
    event: {
      type: 'order-submitted',
      id: 'evt-1',
      partitionKey: 'order-123',
      timestamp: 1709568000000,
      status: 'submitted',
    },
    record: {
      kinesis: { approximateArrivalTimestamp: 1709568001.000 },
    },
    debug: debug('test'),
    ...overrides,
  });

  beforeEach(() => {
    mockDdb = mockClient(DynamoDBDocumentClient);
    BaseConnector.clients = {};
  });

  afterEach(() => {
    mockDdb.restore();
  });

  it('should process change through full pipeline', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-1',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0]).to.have.property('transactResponse');
        expect(results[0]).to.have.property('changeRecord');
        expect(results[0].changeRecord.discriminator).to.equal('change');
        expect(results[0]).to.have.property('newState');
        done();
      });
  });

  it('should filter non-matching event types', (done) => {
    const rule = {
      id: 'ac-2',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const uow = makeUow({ event: { type: 'other-event', id: 'evt-2' } });

    const pipeline = applyChange(rule);

    _([uow])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(0);
        done();
      });
  });

  it('should use custom toAggregateId', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-3',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
      toAggregateId: (uow) => `custom-${uow.event.id}`,
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0].aggregateId).to.equal('custom-evt-1');
        done();
      });
  });

  it('should use custom toChangeData', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-4',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
      toChangeData: () => ({
        commands: [{ command: 'set', arguments: { status: 'custom' } }],
      }),
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0].newState.status).to.equal('custom');
        done();
      });
  });

  it('should apply content filter', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-5',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
      filters: [(uow) => uow.event.status === 'submitted'],
    };

    const uow1 = makeUow({
      event: { type: 'order-submitted', id: 'evt-5a', partitionKey: 'order-1', timestamp: 1709568000000, status: 'draft' },
    });
    const uow2 = makeUow({
      event: { type: 'order-submitted', id: 'evt-5b', partitionKey: 'order-2', timestamp: 1709568000000, status: 'submitted' },
    });

    const pipeline = applyChange(rule);

    _([uow1, uow2])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        done();
      });
  });

  it('should use custom toHeadItem', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-6',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
      toHeadItem: (newState) => ({ status: newState.status }),
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        const head = results[0].transactRequest.TransactItems[0].Update;
        expect(head.ExpressionAttributeValues[':status']).to.equal('submitted');
        done();
      });
  });

  it('should generate deterministic change record SK', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-7',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const uow = makeUow();
    const pipeline = applyChange(rule);

    _([uow])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        const sk = results[0].changeRecord.sk;
        expect(sk).to.match(/^change\|/);
        // SK should contain padded timestamps
        expect(sk).to.include('1709568000000');
        expect(sk).to.include('1709568001000');
        done();
      });
  });

  it('should use ENTITY_TABLE_NAME env var as default', (done) => {
    process.env.ENTITY_TABLE_NAME = 'env-table';
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-8',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        delete process.env.ENTITY_TABLE_NAME;
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        done();
      });
  });

  it('should use default parallel when not specified in rule', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-9',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        done();
      });
  });

  it('should use default toAggregateId and toChangeData', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-10',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0].aggregateId).to.equal('order-123');
        // Default toChangeData wraps event in a set command
        expect(results[0].changeData.commands[0].command).to.equal('set');
        done();
      });
  });

  it('should use default toHeadItem when not specified', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-11',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        done();
      });
  });

  it('should delete stale snapshots after out-of-order change write', (done) => {
    const staleSnapshot = {
      pk: 'order-123',
      sk: 'snapshot|change|1709568010000|1709568011000|uuid-existing',
      version: 5,
      lastChangeSk: 'change|1709568010000|1709568011000|uuid-existing',
      state: { status: 'stale' },
    };

    mockDdb.on(QueryCommand)
      .resolvesOnce({ Items: [] }) // snapshot query (rehydrate)
      .resolvesOnce({ Items: [] }) // changes query (rehydrate)
      .resolvesOnce({ Items: [staleSnapshot] }); // stale snapshot query
    mockDdb.on(TransactWriteCommand).resolves({});
    mockDdb.on(DeleteCommand).resolves({});

    const rule = {
      id: 'ac-stale',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = applyChange(rule);

    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);

        const deleteCalls = mockDdb.commandCalls(DeleteCommand);
        expect(deleteCalls).to.have.lengthOf(1);
        const deleteInput = deleteCalls[0].args[0].input;
        expect(deleteInput.Key).to.deep.equal({ pk: 'order-123', sk: staleSnapshot.sk });
        done();
      });
  });

  it('should sort new change among existing changes for out-of-order handling', (done) => {
    // Return existing changes from DynamoDB — the new change should be sorted among them
    const existingChange = {
      pk: 'order-123',
      sk: 'change|1709568010000|1709568011000|uuid-existing',
      commands: [{ command: 'set', arguments: { count: 1 } }],
    };

    mockDdb.on(QueryCommand)
      .resolvesOnce({ Items: [] }) // snapshot query
      .resolvesOnce({ Items: [existingChange] }) // changes query
      .resolvesOnce({ Items: [] }); // stale snapshot query
    mockDdb.on(TransactWriteCommand).resolves({});

    const rule = {
      id: 'ac-12',
      flavor: applyChange,
      eventType: 'order-submitted',
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = applyChange(rule);

    // The new change has earlier timestamp so should sort before existing
    _([makeUow()])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        // New state should reflect both changes applied in sorted order
        expect(results[0].newState).to.have.property('count', 1);
        done();
      });
  });
});
