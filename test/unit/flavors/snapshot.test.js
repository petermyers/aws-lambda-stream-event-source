import 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';
import { DynamoDBDocumentClient, QueryCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import _ from 'highland';
import { debug } from 'aws-lambda-stream/utils/print';
import BaseConnector from 'aws-lambda-stream/connectors/dynamodb';

import { snapshot } from '../../../src/flavors/snapshot';
import { defineAggregate } from '../../../src/aggregate/define';

describe('flavors/snapshot.js', () => {
  let mockDdb;

  const aggregate = defineAggregate({
    entityName: 'order',
    initialState: { status: '', count: 0 },
    snapshot: { frequency: 5 },
  });

  beforeEach(() => {
    mockDdb = mockClient(DynamoDBDocumentClient);
    BaseConnector.clients = {};
  });

  afterEach(() => {
    mockDdb.restore();
  });

  const makeHeadUow = (version, overrides = {}) => ({
    event: {
      type: version === 1 ? 'INSERT' : 'MODIFY',
      id: 'evt-1',
      raw: {
        new: {
          pk: 'order-123',
          sk: 'order',
          discriminator: 'order',
          version,
        },
      },
    },
    debug: debug('test'),
    ...overrides,
  });

  it('should create snapshot when head record version hits frequency boundary', (done) => {
    const changeSk = 'change|1709568000000|001709568001000|uuid-5';
    mockDdb.on(QueryCommand)
      .resolvesOnce({ Items: [] }) // snapshot query
      .resolvesOnce({
        Items: [
          { pk: 'order-123', sk: changeSk, commands: [{ command: 'set', arguments: { status: 'submitted' } }] },
        ],
      }); // changes query
    mockDdb.on(PutCommand).resolves({});

    const rule = {
      id: 'snap-1',
      flavor: snapshot,
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = snapshot(rule);

    _([makeHeadUow(5)])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0]).to.have.property('putRequest');
        expect(results[0].putRequest.Item.sk).to.equal(`snapshot|${changeSk}`);
        expect(results[0].putRequest.Item.discriminator).to.equal('snapshot');
        expect(results[0].putRequest.Item.lastChangeSk).to.equal(changeSk);
        done();
      });
  });

  it('should filter non-INSERT/MODIFY events', (done) => {
    const rule = {
      id: 'snap-2',
      flavor: snapshot,
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const uow = {
      event: {
        type: 'REMOVE',
        id: 'evt-2',
        raw: {
          new: {
            pk: 'order-123',
            sk: 'order',
            discriminator: 'order',
            version: 5,
          },
        },
      },
      debug: debug('test'),
    };

    const pipeline = snapshot(rule);

    _([uow])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(0);
        done();
      });
  });

  it('should filter non-head-record discriminators', (done) => {
    const rule = {
      id: 'snap-3',
      flavor: snapshot,
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const uow = {
      event: {
        type: 'INSERT',
        id: 'evt-3',
        raw: {
          new: {
            pk: 'order-123',
            sk: 'change|1709568000000|001709568001000|uuid-1',
            discriminator: 'change',
            version: 5,
          },
        },
      },
      debug: debug('test'),
    };

    const pipeline = snapshot(rule);

    _([uow])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(0);
        done();
      });
  });

  it('should filter when version does not hit frequency boundary', (done) => {
    const rule = {
      id: 'snap-4',
      flavor: snapshot,
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = snapshot(rule);

    _([makeHeadUow(3)])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(0);
        done();
      });
  });

  it('should filter when no snapshot frequency configured', (done) => {
    const aggNoSnap = defineAggregate({
      entityName: 'order',
      initialState: {},
    });

    const rule = {
      id: 'snap-5',
      flavor: snapshot,
      aggregate: aggNoSnap,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = snapshot(rule);

    _([makeHeadUow(5)])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(0);
        done();
      });
  });

  it('should support dynamodb.NewImage raw format', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(PutCommand).resolves({});

    const rule = {
      id: 'snap-6',
      flavor: snapshot,
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const uow = {
      event: {
        type: 'MODIFY',
        id: 'evt-6',
        raw: {
          dynamodb: {
            NewImage: {
              pk: 'order-456',
              sk: 'order',
              discriminator: 'order',
              version: 10,
            },
          },
        },
      },
      debug: debug('test'),
    };

    const pipeline = snapshot(rule);

    _([uow])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0].putRequest.Item.pk).to.equal('order-456');
        done();
      });
  });

  it('should use ENTITY_TABLE_NAME env var as default', (done) => {
    process.env.ENTITY_TABLE_NAME = 'env-snap-table';
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(PutCommand).resolves({});

    const rule = {
      id: 'snap-7',
      flavor: snapshot,
      aggregate,
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = snapshot(rule);

    _([makeHeadUow(5)])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        delete process.env.ENTITY_TABLE_NAME;
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        done();
      });
  });

  it('should filter when raw.new is missing', (done) => {
    const rule = {
      id: 'snap-8',
      flavor: snapshot,
      aggregate,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const uow = {
      event: {
        type: 'INSERT',
        id: 'evt-8',
        raw: {},
      },
      debug: debug('test'),
    };

    const pipeline = snapshot(rule);

    _([uow])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(0);
        done();
      });
  });

  it('should handle INSERT of first head record', (done) => {
    mockDdb.on(QueryCommand).resolves({ Items: [] });
    mockDdb.on(PutCommand).resolves({});

    const aggFreq1 = defineAggregate({
      entityName: 'order',
      initialState: {},
      snapshot: { frequency: 1 },
    });

    const rule = {
      id: 'snap-9',
      flavor: snapshot,
      aggregate: aggFreq1,
      tableName: 'my-table',
      debug: debug('test'),
      parallel: 1,
    };

    const pipeline = snapshot(rule);

    _([makeHeadUow(1)])
      .through(pipeline)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        done();
      });
  });
});
