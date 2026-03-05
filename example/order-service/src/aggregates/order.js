import { defineAggregate } from 'aws-lambda-stream-event-source';

export default defineAggregate({
  entityName: 'order',
  initialState: {
    status: 'new',
    items: [],
    total: 0,
    customerName: '',
  },
  commands: {
    'place-order': (state, cmd) => ({
      commands: [
        {
          command: 'set',
          arguments: {
            status: 'placed',
            customerName: cmd.customerName,
            items: cmd.items,
            total: cmd.items.reduce((sum, i) => sum + i.price * (i.quantity || 1), 0),
          },
        },
      ],
    }),
    'add-item': (state, cmd) => ({
      commands: [
        { command: 'set', arguments: { items: [...state.items, cmd.item] } },
        { command: 'increment', arguments: { field: 'total', value: cmd.item.price * (cmd.item.quantity || 1) } },
      ],
    }),
    'cancel-order': (state, cmd) => {
      if (state.status === 'shipped') throw new Error('Cannot cancel a shipped order');
      return {
        commands: [
          { command: 'set', arguments: { status: 'cancelled', reason: cmd.reason } },
        ],
      };
    },
    'ship-order': (state, cmd) => {
      if (state.status !== 'placed') throw new Error('Can only ship a placed order');
      return {
        commands: [
          { command: 'set', arguments: { status: 'shipped', trackingNumber: cmd.trackingNumber } },
        ],
      };
    },
  },
  snapshot: { frequency: 10 },
  ttl: 33,
});
