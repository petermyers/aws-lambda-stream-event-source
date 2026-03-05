import 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';

import { defineAggregate } from '../../../src/aggregate/define';
import { executeCommand } from '../../../src/aggregate/execute';

describe('aggregate/execute.js', () => {
  const aggregate = defineAggregate({
    entityName: 'order',
    initialState: { status: '', count: 0 },
    commands: {
      'submit-order': (state, command) => ({
        commands: [{ command: 'set', arguments: { status: 'submitted', name: command.name } }],
      }),
    },
    snapshot: { frequency: 5 },
  });

  it('should execute a command on a new aggregate', async () => {
    const connector = {
      query: sinon.stub()
        .onFirstCall().resolves([])
        .onSecondCall().resolves([]),
      transactWrite: sinon.stub().resolves({}),
    };

    const result = await executeCommand({
      aggregate,
      aggregateId: 'order-123',
      command: { type: 'submit-order', name: 'Hello' },
      connector,
      tableName: 'my-table',
    });

    expect(result.state).to.deep.equal({ status: 'submitted', count: 0, name: 'Hello' });
    expect(result.version).to.equal(1);
    expect(result.changeRecord).to.have.property('sk');
    expect(result.changeRecord.discriminator).to.equal('change');
    expect(connector.transactWrite).to.have.been.calledOnce;
  });

  it('should retry on version conflict', async () => {
    const versionConflictErr = new Error('Transaction cancelled');
    versionConflictErr.name = 'TransactionCanceledException';
    versionConflictErr.CancellationReasons = [
      { Code: 'ConditionalCheckFailed' },
      { Code: 'None' },
    ];

    const connector = {
      query: sinon.stub()
        .onCall(0).resolves([])
        .onCall(1).resolves([])
        .onCall(2).resolves([])
        .onCall(3).resolves([
          {
            pk: 'order-123',
            sk: 'change|1709568000000|001709568001000|uuid-1',
            commands: [{ command: 'set', arguments: { status: 'created' } }],
          },
        ]),
      transactWrite: sinon.stub()
        .onFirstCall().rejects(versionConflictErr)
        .onSecondCall().resolves({}),
    };

    const result = await executeCommand({
      aggregate,
      aggregateId: 'order-123',
      command: { type: 'submit-order', name: 'Retry' },
      connector,
      tableName: 'my-table',
    });

    expect(result.version).to.equal(2);
    expect(connector.transactWrite).to.have.been.calledTwice;
  });

  it('should throw after max retries exceeded', async () => {
    const versionConflictErr = new Error('Transaction cancelled');
    versionConflictErr.name = 'TransactionCanceledException';
    versionConflictErr.CancellationReasons = [
      { Code: 'ConditionalCheckFailed' },
    ];

    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().rejects(versionConflictErr),
    };

    try {
      await executeCommand({
        aggregate,
        aggregateId: 'order-123',
        command: { type: 'submit-order', name: 'Fail' },
        connector,
        tableName: 'my-table',
        maxRetries: 2,
      });
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('TransactionCanceledException');
      expect(connector.transactWrite.callCount).to.equal(2);
    }
  });

  it('should throw non-conflict errors immediately', async () => {
    const otherErr = new Error('Some other error');
    otherErr.name = 'InternalServerError';

    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().rejects(otherErr),
    };

    try {
      await executeCommand({
        aggregate,
        aggregateId: 'order-123',
        command: { type: 'submit-order', name: 'Fail' },
        connector,
        tableName: 'my-table',
      });
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.name).to.equal('InternalServerError');
      expect(connector.transactWrite).to.have.been.calledOnce;
    }
  });

  it('should throw on unknown command type', async () => {
    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().resolves({}),
    };

    try {
      await executeCommand({
        aggregate,
        aggregateId: 'order-123',
        command: { type: 'unknown-command' },
        connector,
        tableName: 'my-table',
      });
      expect.fail('should have thrown');
    } catch (err) {
      expect(err.message).to.equal('Unknown command type: unknown-command');
    }
  });

  it('should use toHeadItem to add fields to head record', async () => {
    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().resolves({}),
    };

    await executeCommand({
      aggregate,
      aggregateId: 'order-123',
      command: { type: 'submit-order', name: 'WithHead' },
      connector,
      tableName: 'my-table',
      toHeadItem: (newState) => ({ name: newState.name }),
    });

    const params = connector.transactWrite.firstCall.args[0];
    const head = params.TransactItems[0].Update;
    expect(head.ExpressionAttributeValues[':name']).to.equal('WithHead');
  });

  it('should use ENTITY_TABLE_NAME env var as default', async () => {
    process.env.ENTITY_TABLE_NAME = 'env-table';
    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().resolves({}),
    };

    const result = await executeCommand({
      aggregate,
      aggregateId: 'order-env',
      command: { type: 'submit-order', name: 'EnvDefault' },
      connector,
    });

    delete process.env.ENTITY_TABLE_NAME;
    expect(result.version).to.equal(1);
    const params = connector.transactWrite.firstCall.args[0];
    expect(params.TransactItems[0].Update.TableName).to.equal('env-table');
  });

  it('should use default maxRetries', async () => {
    const versionConflictErr = new Error('Transaction cancelled');
    versionConflictErr.name = 'TransactionCanceledException';
    versionConflictErr.CancellationReasons = [
      { Code: 'ConditionalCheckFailed' },
    ];

    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().rejects(versionConflictErr),
    };

    try {
      await executeCommand({
        aggregate,
        aggregateId: 'order-retry',
        command: { type: 'submit-order', name: 'MaxRetry' },
        connector,
        tableName: 'my-table',
      });
      expect.fail('should have thrown');
    } catch (err) {
      expect(connector.transactWrite.callCount).to.equal(3);
    }
  });

  it('should handle TransactionCanceledException without CancellationReasons', async () => {
    const err = new Error('Transaction cancelled');
    err.name = 'TransactionCanceledException';

    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().rejects(err),
    };

    try {
      await executeCommand({
        aggregate,
        aggregateId: 'order-123',
        command: { type: 'submit-order', name: 'NoCR' },
        connector,
        tableName: 'my-table',
      });
      expect.fail('should have thrown');
    } catch (e) {
      expect(e.name).to.equal('TransactionCanceledException');
      expect(connector.transactWrite).to.have.been.calledOnce;
    }
  });

  it('should handle TransactionCanceledException without ConditionalCheckFailed', async () => {
    const err = new Error('Transaction cancelled');
    err.name = 'TransactionCanceledException';
    err.CancellationReasons = [
      { Code: 'ValidationError' },
    ];

    const connector = {
      query: sinon.stub().resolves([]),
      transactWrite: sinon.stub().rejects(err),
    };

    try {
      await executeCommand({
        aggregate,
        aggregateId: 'order-123',
        command: { type: 'submit-order', name: 'Fail' },
        connector,
        tableName: 'my-table',
      });
      expect.fail('should have thrown');
    } catch (e) {
      expect(e.name).to.equal('TransactionCanceledException');
      expect(connector.transactWrite).to.have.been.calledOnce;
    }
  });
});
