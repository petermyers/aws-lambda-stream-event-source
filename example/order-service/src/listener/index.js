import {
  initialize,
  initializeFrom,
  fromKinesis,
} from 'aws-lambda-stream';

import RULES from './rules';

const PIPELINES = initializeFrom(RULES);

const handler = async (event) =>
  initialize(PIPELINES)
    .assemble(fromKinesis(event));

export const handle = handler;
