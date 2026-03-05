import _ from 'highland';

import { rejectWithFault } from 'aws-lambda-stream/utils/faults';
import { debug as d } from 'aws-lambda-stream/utils/print';
import { ratelimit } from 'aws-lambda-stream/utils/ratelimit';

import Connector from '../connectors/dynamodb';

export const transactWriteDynamoDB = ({
  id: pipelineId,
  debug = d('dynamodb'),
  parallel = Number(process.env.UPDATE_PARALLEL) || Number(process.env.PARALLEL) || 4,
  timeout = Number(process.env.DYNAMODB_TIMEOUT) || Number(process.env.TIMEOUT) || 1000,
  step = 'transact',
  ...opt
} = {}) => {
  const connector = new Connector({
    pipelineId, debug, timeout, ...opt,
  });

  const invoke = (uow) => {
    if (!uow.transactRequest) return _(Promise.resolve(uow));

    const p = () => connector.transactWrite(uow.transactRequest, uow)
      .then((transactResponse) => ({ ...uow, transactResponse }))
      .catch(rejectWithFault(uow));

    return _(uow.metrics?.w(p, step) || p());
  };

  return (s) => s
    .through(ratelimit(opt))
    .map(invoke)
    .parallel(parallel);
};
