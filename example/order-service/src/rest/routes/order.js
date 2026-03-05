import { EventSourceConnector, executeCommand, loadAggregate } from 'aws-lambda-stream-event-source';

import orderAggregate from '../../aggregates/order';

export default (app) => {
  app.get('/orders/:id', async (req, res) => {
    const connector = new EventSourceConnector({
      debug: require('debug')('rest'),
      tableName: process.env.ENTITY_TABLE_NAME,
    });

    const { state, version } = await loadAggregate({
      aggregate: orderAggregate,
      aggregateId: req.params.id,
      connector,
    });

    return { version, state };
  });

  app.post('/orders/:id/place', async (req, res) => {
    const connector = new EventSourceConnector({
      debug: require('debug')('rest'),
      tableName: process.env.ENTITY_TABLE_NAME,
    });

    const result = await executeCommand({
      aggregate: orderAggregate,
      aggregateId: req.params.id,
      command: { type: 'place-order', ...req.body },
      connector,
    });

    return { version: result.version, state: result.state };
  });

  app.post('/orders/:id/add-item', async (req, res) => {
    const connector = new EventSourceConnector({
      debug: require('debug')('rest'),
      tableName: process.env.ENTITY_TABLE_NAME,
    });

    const result = await executeCommand({
      aggregate: orderAggregate,
      aggregateId: req.params.id,
      command: { type: 'add-item', ...req.body },
      connector,
    });

    return { version: result.version, state: result.state };
  });

  app.post('/orders/:id/cancel', async (req, res) => {
    const connector = new EventSourceConnector({
      debug: require('debug')('rest'),
      tableName: process.env.ENTITY_TABLE_NAME,
    });

    const result = await executeCommand({
      aggregate: orderAggregate,
      aggregateId: req.params.id,
      command: { type: 'cancel-order', ...req.body },
      connector,
    });

    return { version: result.version, state: result.state };
  });

  app.post('/orders/:id/ship', async (req, res) => {
    const connector = new EventSourceConnector({
      debug: require('debug')('rest'),
      tableName: process.env.ENTITY_TABLE_NAME,
    });

    const result = await executeCommand({
      aggregate: orderAggregate,
      aggregateId: req.params.id,
      command: { type: 'ship-order', ...req.body },
      connector,
    });

    return { version: result.version, state: result.state };
  });
};
