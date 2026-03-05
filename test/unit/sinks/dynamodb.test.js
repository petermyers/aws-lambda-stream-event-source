import 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';
import { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import _ from 'highland';
import BaseConnector from 'aws-lambda-stream/connectors/dynamodb';

import { transactWriteDynamoDB } from '../../../src/sinks/dynamodb';

describe('sinks/dynamodb.js', () => {
  let mockDdb;

  beforeEach(() => {
    mockDdb = mockClient(DynamoDBDocumentClient);
    BaseConnector.clients = {};
  });

  afterEach(() => {
    mockDdb.restore();
  });

  it('should transact write uow with transactRequest', (done) => {
    mockDdb.on(TransactWriteCommand).resolves({});

    const uow = {
      transactRequest: {
        TransactItems: [
          { Put: { TableName: 't', Item: { pk: '1', sk: 'e' } } },
        ],
      },
    };

    const sink = transactWriteDynamoDB({ id: 'test-sink-1' });

    _([uow])
      .through(sink)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0]).to.have.property('transactResponse');
        done();
      });
  });

  it('should pass through uow without transactRequest', (done) => {
    const uow = { someField: 'value' };

    const sink = transactWriteDynamoDB({ id: 'test-sink-2' });

    _([uow])
      .through(sink)
      .collect()
      .toCallback((err, results) => {
        expect(err).to.be.null;
        expect(results).to.have.lengthOf(1);
        expect(results[0]).to.deep.equal(uow);
        done();
      });
  });

  it('should handle errors with fault', (done) => {
    mockDdb.on(TransactWriteCommand).rejects(new Error('boom'));

    const uow = {
      transactRequest: {
        TransactItems: [
          { Put: { TableName: 't', Item: { pk: '1', sk: 'e' } } },
        ],
      },
    };

    const sink = transactWriteDynamoDB({ id: 'test-sink-3' });

    _([uow])
      .through(sink)
      .errors((err) => {
        expect(err.message).to.equal('boom');
        expect(err.uow).to.equal(uow);
        done();
      })
      .resume();
  });
});
