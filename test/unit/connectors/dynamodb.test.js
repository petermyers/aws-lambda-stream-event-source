import 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';
import { DynamoDBDocumentClient, TransactWriteCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { debug } from 'aws-lambda-stream/utils/print';
import BaseConnector from 'aws-lambda-stream/connectors/dynamodb';

import Connector from '../../../src/connectors/dynamodb';

describe('connectors/dynamodb.js', () => {
  let mockDdb;

  beforeEach(() => {
    mockDdb = mockClient(DynamoDBDocumentClient);
    BaseConnector.clients = {};
  });

  afterEach(() => {
    mockDdb.restore();
  });

  it('should send transactWrite command', async () => {
    const spy = sinon.spy((_) => ({}));
    mockDdb.on(TransactWriteCommand).callsFake(spy);

    const connector = new Connector({
      debug: debug('test'),
      tableName: 'my-table',
      pipelineId: 'test-1',
    });

    const params = {
      TransactItems: [
        {
          Put: {
            TableName: 'my-table',
            Item: { pk: '1', sk: 'event|000001' },
          },
        },
      ],
    };

    const result = await connector.transactWrite(params);
    expect(spy).to.have.been.calledOnce;
    expect(result).to.deep.equal({});
  });

  it('should not prepend tableName to transactWrite params', async () => {
    const spy = sinon.spy((_) => ({}));
    mockDdb.on(TransactWriteCommand).callsFake(spy);

    const connector = new Connector({
      debug: debug('test'),
      tableName: 'my-table',
      pipelineId: 'test-2',
    });

    const params = {
      TransactItems: [
        {
          Put: {
            TableName: 'specific-table',
            Item: { pk: '1', sk: 'event|000001' },
          },
        },
      ],
    };

    await connector.transactWrite(params);

    expect(spy).to.have.been.calledOnce;
    // Verify no top-level TableName was prepended (unlike put/update)
    const callInput = spy.firstCall.args[0]?.input || spy.firstCall.args[0];
    expect(callInput).to.not.have.property('TableName');
    expect(callInput.TransactItems).to.deep.equal(params.TransactItems);
  });

  it('should send delete command with tableName', async () => {
    const spy = sinon.spy((_) => ({}));
    mockDdb.on(DeleteCommand).callsFake(spy);

    const connector = new Connector({
      debug: debug('test'),
      tableName: 'my-table',
      pipelineId: 'test-del',
    });

    const result = await connector.delete({
      Key: { pk: 'order-123', sk: 'snapshot|change|123|456|uuid' },
    });

    expect(spy).to.have.been.calledOnce;
    const callInput = spy.firstCall.args[0]?.input || spy.firstCall.args[0];
    expect(callInput.TableName).to.equal('my-table');
    expect(callInput.Key).to.deep.equal({ pk: 'order-123', sk: 'snapshot|change|123|456|uuid' });
    expect(result).to.deep.equal({});
  });

  it('should reject on error', async () => {
    mockDdb.on(TransactWriteCommand).rejects(new Error('TransactionFailed'));

    const connector = new Connector({
      debug: debug('test'),
      tableName: 'my-table',
      pipelineId: 'test-3',
    });

    try {
      await connector.transactWrite({ TransactItems: [] });
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.message).to.equal('TransactionFailed');
    }
  });
});
