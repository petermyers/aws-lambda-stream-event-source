/* eslint import/no-extraneous-dependencies: ["error", {"devDependencies": true}] */
import { TransactWriteCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import Connector from 'aws-lambda-stream/connectors/dynamodb';

class EventSourceConnector extends Connector {
  transactWrite(inputParams, ctx) {
    return this._sendCommand(new TransactWriteCommand(inputParams), ctx);
  }

  delete(inputParams, ctx) {
    const params = {
      TableName: this.tableName,
      ...inputParams,
    };
    return this._sendCommand(new DeleteCommand(params), ctx);
  }
}

export default EventSourceConnector;
