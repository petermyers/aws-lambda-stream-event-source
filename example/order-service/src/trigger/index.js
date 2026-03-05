import {
  initialize,
  initializeFrom,
  fromDynamodb,
} from 'aws-lambda-stream';

import RULES from './rules';

const PIPELINES = initializeFrom(RULES);

const handler = async (event) =>
  initialize(PIPELINES)
    .assemble(fromDynamodb(event));

export const handle = handler;
