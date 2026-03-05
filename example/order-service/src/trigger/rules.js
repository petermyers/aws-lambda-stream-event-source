import { snapshot } from 'aws-lambda-stream-event-source';
import { cdc } from 'aws-lambda-stream';

import orderAggregate from '../aggregates/order';

const toOrderEvent = (uow) => ({
  ...uow,
  event: {
    ...uow.event,
    raw: undefined,
    item: uow.event.raw?.new,
  },
});

export default [
  {
    id: 'order-snapshot',
    flavor: snapshot,
    aggregate: orderAggregate,
  },
  {
    id: 'order-cdc',
    flavor: cdc,
    eventType: /order-(placed|cancelled|shipped)/,
    toEvent: toOrderEvent,
  },
];
