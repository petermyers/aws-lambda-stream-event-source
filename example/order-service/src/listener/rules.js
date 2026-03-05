import { applyChange, projectHeadFields } from 'aws-lambda-stream-event-source';

import orderAggregate from '../aggregates/order';

export default [
  {
    id: 'order-place',
    flavor: applyChange,
    eventType: 'place-order',
    aggregate: orderAggregate,
    toChangeData: (uow) => ({
      commands: [
        {
          command: 'set',
          arguments: {
            status: 'placed',
            customerName: uow.event.customerName,
            items: uow.event.items,
            total: uow.event.items.reduce((sum, i) => sum + i.price * (i.quantity || 1), 0),
          },
        },
      ],
    }),
    toHeadItem: projectHeadFields(['status', 'total', 'customerName']),
  },
  {
    id: 'order-add-item',
    flavor: applyChange,
    eventType: 'add-item',
    aggregate: orderAggregate,
    toChangeData: (uow) => ({
      commands: [
        { command: 'set', arguments: { items: uow.event.items } },
        { command: 'increment', arguments: { field: 'total', value: uow.event.item.price * (uow.event.item.quantity || 1) } },
      ],
    }),
    toHeadItem: projectHeadFields(['status', 'total', 'customerName']),
  },
  {
    id: 'order-cancel',
    flavor: applyChange,
    eventType: 'cancel-order',
    aggregate: orderAggregate,
    toChangeData: (uow) => ({
      commands: [
        { command: 'set', arguments: { status: 'cancelled', reason: uow.event.reason } },
      ],
    }),
    toHeadItem: projectHeadFields(['status', 'total', 'customerName']),
  },
  {
    id: 'order-ship',
    flavor: applyChange,
    eventType: 'ship-order',
    aggregate: orderAggregate,
    toChangeData: (uow) => ({
      commands: [
        { command: 'set', arguments: { status: 'shipped', trackingNumber: uow.event.trackingNumber } },
      ],
    }),
    toHeadItem: projectHeadFields(['status', 'total', 'customerName']),
  },
];
