# aws-lambda-stream-event-source

Event sourcing extension for [aws-lambda-stream](https://github.com/jgilbert01/aws-lambda-stream). Provides aggregate definitions, change-based state transitions with built-in commands, persistence with optimistic concurrency, idempotent writes, and out-of-order change handling.

## Install

```sh
npm install aws-lambda-stream-event-source
```

### Peer Dependencies

This library requires `aws-lambda-stream` and its peer dependencies:

```sh
npm install aws-lambda-stream @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb highland lodash bluebird debug uuid
```

## Concepts

This library uses a **single DynamoDB table** (the same one used by existing `aws-lambda-stream` entity records) to store three record types per aggregate:

| Record | pk | sk | discriminator |
|---|---|---|---|
| Entity head | `order-123` | `order` | `order` |
| Change | `order-123` | `change\|{event_ts}\|{received_ts}\|{uuid}` | `change` |
| Snapshot | `order-123` | `snapshot\|{lastChangeSk}` | `snapshot` |

All writes use `TransactWriteItems` to atomically update the head record, insert a change record, and optionally write a snapshot -- with optimistic concurrency via a version check on the head record.

### Changes

Changes are the fundamental unit of state transition. Each change record contains an array of **commands** -- built-in operations like `set`, `increment`, `merge`, etc. -- that describe how to transform the aggregate's state. Changes are immutable and the **source of truth** for state.

Each change is stored as a single DynamoDB item with a timestamp-based sort key:

```
change|{event_ts_padded}|{received_ts_padded}|{uuid}
```

- **event_ts** -- when the triggering event occurred (13-digit zero-padded epoch millis)
- **received_ts** -- when the record was received for processing (Kinesis `approximateArrivalTimestamp` or `Date.now()` for REST)
- **uuid** -- deterministic v5 UUID (Kinesis path) or random v4 UUID (REST path)

This format enables two key properties:
- **Natural chronological ordering** -- DynamoDB's lexicographic sort on the SK means changes replay in the correct order, and out-of-order arrivals are handled automatically.
- **Idempotency** -- on the Kinesis path, the SK is fully deterministic (same inputs produce the same SK), so retried records produce a duplicate SK that fails the `attribute_not_exists(pk)` condition, preventing duplicate writes.

A change record looks like:

```js
{
  pk: 'order-123',
  sk: 'change|1709568000000|1709568001000|a1b2c3d4-...',
  discriminator: 'change',
  timestamp: 1709568000000,
  insertedAt: 1709568001000,
  eventType: 'order-submitted',
  commands: [
    { command: 'set', arguments: { status: 'submitted', customerName: 'Jane' } },
  ],
}
```

#### Built-in Commands

| Command | Description | Arguments |
|---------|-------------|-----------|
| `set` | Shallow-merge fields into state | `{ field: value, ... }` |
| `increment` | Add to a numeric field | `{ field, value }` |
| `decrement` | Subtract from a numeric field | `{ field, value }` |
| `remove` | Remove a field from state | `{ field }` |
| `merge` | Deep-merge into state | `{ nested: { field: value } }` |
| `custom` | Delegate to a named custom command | `{ name, ...args }` |

### Snapshots

As an aggregate accumulates changes, replaying the full history on every write becomes expensive. Snapshots solve this by periodically capturing the aggregate's complete state at a point in time.

When `snapshot.frequency` is set on an aggregate (e.g., `{ frequency: 10 }`), a snapshot is written every N changes. The snapshot record stores the full state, the version, and the SK of the last included change:

```js
{
  pk: 'order-123',
  sk: 'snapshot|change|1709568000000|1709568001000|a1b2c3d4-...',
  discriminator: 'snapshot',
  version: 10,
  lastChangeSk: 'change|1709568000000|1709568001000|a1b2c3d4-...',
  state: { status: 'placed', items: [...], total: 99.99 },
}
```

Each snapshot gets a unique SK (`snapshot|{lastChangeSk}`), so multiple snapshots coexist for the same aggregate. During rehydration, the library loads the most recent snapshot (via a reverse query on the `snapshot|` prefix), then queries only the changes *after* that snapshot's `lastChangeSk`. For an aggregate at version 47 with a snapshot at version 40, only 7 changes need to be replayed instead of all 47.

Snapshots can be written in two ways:
- **Inline** during `executeCommand` / `applyChange` flavor -- when the new version is a multiple of the frequency, the snapshot `Put` is included in the same `TransactWriteItems` call.
- **Reactively** via the `snapshot` flavor -- a trigger Lambda watches the DynamoDB stream for head record updates at snapshot boundaries and writes the snapshot asynchronously.

### Out-of-Order Change Processing

Events arriving via Kinesis or EventBridge may be delivered out of order -- an event with an earlier timestamp can arrive after events with later timestamps have already been persisted. The library handles this transparently in the `applyChange` flavor.

When a change arrives, its sort key determines its chronological position among existing changes. The `applyChange` pipeline:

1. **Finds the right snapshot** -- instead of using the most recent snapshot (which may have been computed without the incoming change), the library scans backwards to find a snapshot whose `lastChangeSk` predates the incoming change's SK. This ensures the replay base includes all changes in the correct order.

2. **Replays from the correct base** -- all changes from that snapshot forward (plus the incoming change) are sorted by SK and replayed against `initialState`, producing the correct aggregate state regardless of arrival order.

3. **Invalidates stale snapshots** -- after the successful write, any snapshots with a `lastChangeSk` *after* the incoming change are deleted. These snapshots were computed without the out-of-order change and now contain incorrect state. The `snapshot` flavor will naturally recreate them at the next version boundary.

This means out-of-order changes are safe by default -- no special configuration or handling is required. The deterministic SK format ensures changes always replay in the right order, the multi-snapshot model ensures the correct replay base is found, and stale snapshot cleanup prevents future reads from using corrupted state.

### Entity Head

The entity head is a summary record that represents the aggregate's current state in a queryable form. Unlike changes (which are append-only) and snapshots (which store the full internal state), the head record holds only the fields you choose to project via `toHeadItem`.

The head record uses the aggregate's `entityName` as its sort key (e.g., `sk = 'order'`) and is **updated atomically** with every change as part of the same `TransactWriteItems` call. It carries a `version` field used for optimistic concurrency -- on the first write, a `ConditionExpression` of `attribute_not_exists(pk)` ensures no duplicate creates; on subsequent writes, `version = :expectedVersion` ensures no concurrent modifications.

```js
{
  pk: 'order-123',
  sk: 'order',
  discriminator: 'order',
  version: 3,
  status: 'placed',
  total: 49.97,
  customerName: 'Jane Doe',
}
```

The head record serves two purposes:
- **Concurrency control** -- the `version` field acts as the optimistic lock. If two commands target the same aggregate concurrently, one will fail the condition check and be retried (up to `maxRetries`).
- **Direct reads** -- because projected fields live on the head record, you can read an aggregate's current status with a single `GetItem` instead of rehydrating from changes. This is especially useful for GSI queries (the table's `gsi1` index uses `discriminator` as the partition key), letting you query all orders by status without replaying any changes.

## Usage

### 1. Define an Aggregate

An aggregate bundles together an entity name, initial state, REST command handlers, and optional custom commands for the change replay engine.

```js
import { defineAggregate } from 'aws-lambda-stream-event-source';

const orderAggregate = defineAggregate({
  entityName: 'order',

  initialState: {
    status: 'new',
    items: [],
    total: 0,
  },

  // REST command handlers: (state, command, context) => { commands: [...] }
  // These validate state and produce change data for the executeCommand path.
  commands: {
    'place-order': (state, command) => ({
      commands: [
        {
          command: 'set',
          arguments: {
            status: 'placed',
            items: command.items,
            total: command.items.reduce((sum, i) => sum + i.price, 0),
          },
        },
      ],
    }),

    'cancel-order': (state, command) => {
      if (state.status !== 'placed') {
        throw new Error('Can only cancel a placed order');
      }
      return {
        commands: [
          { command: 'set', arguments: { status: 'cancelled', reason: command.reason } },
        ],
      };
    },

    'add-item': (state, command) => ({
      commands: [
        { command: 'set', arguments: { items: [...state.items, command.item] } },
        { command: 'increment', arguments: { field: 'total', value: command.item.price } },
      ],
    }),
  },

  // Custom commands for the change replay engine (optional).
  // Used when built-in commands (set, increment, etc.) aren't sufficient.
  customCommands: {
    'compute-discount': (state, args) => ({
      ...state,
      discount: state.total * args.rate,
      total: state.total * (1 - args.rate),
    }),
  },

  // Take a snapshot every 10 changes for faster rehydration
  snapshot: { frequency: 10 },

  // TTL in days for change and snapshot records (optional)
  ttl: 33,
});
```

### 2. Synchronous Command Execution (REST API)

Use `executeCommand` to run a command directly, such as from an API Gateway Lambda handler. It handles the full lifecycle: rehydrate state, run the command handler, build a change record, persist atomically, and retry on version conflicts.

```js
import { executeCommand, EventSourceConnector } from 'aws-lambda-stream-event-source';

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const body = JSON.parse(event.body);

  const connector = new EventSourceConnector({
    debug: require('debug')('order'),
    tableName: process.env.ENTITY_TABLE_NAME,
    pipelineId: 'rest-api',
  });

  try {
    const result = await executeCommand({
      aggregate: orderAggregate,
      aggregateId: id,
      command: { type: 'place-order', ...body },
      connector,
      tableName: process.env.ENTITY_TABLE_NAME,

      // Project specific fields onto the head record
      toHeadItem: (newState) => ({
        status: newState.status,
        total: newState.total,
      }),

      // Retry up to 5 times on version conflicts (default: 3)
      maxRetries: 5,
    });

    return {
      statusCode: 200,
      body: JSON.stringify({
        version: result.version,
        state: result.state,
      }),
    };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
```

### 3. Rehydrate Aggregate State

Use `loadAggregate` to read the current state of an aggregate without modifying it. Useful for query endpoints.

```js
import { loadAggregate, EventSourceConnector } from 'aws-lambda-stream-event-source';

const connector = new EventSourceConnector({
  debug: require('debug')('order'),
  tableName: process.env.ENTITY_TABLE_NAME,
  pipelineId: 'query-api',
});

const { state, version, changes, snapshot } = await loadAggregate({
  aggregate: orderAggregate,
  aggregateId: 'order-123',
  connector,
});

// state:    the fully rehydrated aggregate state
// version:  the current version number
// changes:  the change records replayed after the snapshot (if any)
// snapshot: the snapshot record used as the base (if any)
```

### 4. Asynchronous Change Processing (Stream Pipeline)

Use the `applyChange` flavor to process events arriving via Kinesis or EventBridge as part of an `aws-lambda-stream` pipeline. Each event is transformed into a change record with built-in commands, then persisted atomically.

```js
import { initialize, initializeFrom } from 'aws-lambda-stream/pipelines';
import { fromKinesis, toPromise } from 'aws-lambda-stream';
import { applyChange, projectHeadFields } from 'aws-lambda-stream-event-source';

const RULES = [
  {
    id: 'order-place',
    flavor: applyChange,
    eventType: 'place-order',
    aggregate: orderAggregate,
    tableName: process.env.ENTITY_TABLE_NAME,

    // Extract the aggregate ID from the incoming event
    toAggregateId: (uow) => uow.event.partitionKey,

    // Transform the incoming event into change data (commands array)
    toChangeData: (uow) => ({
      commands: [
        {
          command: 'set',
          arguments: {
            status: 'placed',
            customerName: uow.event.customerName,
            items: uow.event.items,
            total: uow.event.items.reduce((sum, i) => sum + i.price, 0),
          },
        },
      ],
    }),

    // Project fields onto the head record
    toHeadItem: projectHeadFields(['status', 'total', 'customerName']),
  },

  {
    id: 'order-cancel',
    flavor: applyChange,
    eventType: ['cancel-order', 'admin-cancel-order'],  // array match
    aggregate: orderAggregate,
    tableName: process.env.ENTITY_TABLE_NAME,
    toAggregateId: (uow) => uow.event.partitionKey,
    toChangeData: (uow) => ({
      commands: [
        { command: 'set', arguments: { status: 'cancelled', reason: uow.event.reason } },
      ],
    }),

    // Content-based filter: only process if order value > 100
    filters: [(uow) => uow.event.orderValue > 100],
  },
];

const pipelines = initializeFrom(RULES);
const { assemble } = initialize(pipelines);

export const handler = async (event) =>
  toPromise(assemble(fromKinesis(event)));
```

#### applyChange Flavor UOW Shape

Each unit-of-work (UOW) flows through the pipeline and accumulates fields at each stage:

```
Input:    { record, event }
          |
filter -> { record, event }                          -- match eventType + content filters
          |
toAggregateId -> { ...uow, aggregateId }             -- string ID for the aggregate
          |
toChangeData -> { ...uow, changeData }               -- { commands: [...] }
          |
buildChangeRecord -> { ...uow, changeRecord }        -- full DynamoDB item with SK
          |
rehydrateAndCompute -> { ...uow, aggregateState, aggregateVersion, newState }
          |
toTransactRequest -> { ...uow, transactRequest }     -- build TransactWriteItems
          |
transactWriteDynamoDB -> { ...uow, transactResponse } -- write to DynamoDB
```

#### Default Behaviors

When `toAggregateId` is not specified, it defaults to `uow.event.partitionKey`. When `toChangeData` is not specified, it defaults to wrapping the event in a `set` command: `{ commands: [{ command: 'set', arguments: uow.event }] }`.

Timestamps default to `uow.event.timestamp` (or `Date.now()`) for event timestamp, and `uow.record.kinesis.approximateArrivalTimestamp` for received timestamp. Both can be overridden via `toEventTimestamp` and `toReceivedTimestamp` on the rule.

### 5. Reactive Snapshots (DynamoDB Stream Trigger)

Use the `snapshot` flavor in a trigger Lambda that watches the DynamoDB stream. When it sees a head record update where the version is a multiple of the snapshot frequency, it rehydrates the full state and writes a snapshot.

```js
import { initialize, initializeFrom } from 'aws-lambda-stream/pipelines';
import { fromDynamodb, toPromise } from 'aws-lambda-stream';
import { snapshot } from 'aws-lambda-stream-event-source';

const RULES = [
  {
    id: 'order-snapshot',
    flavor: snapshot,
    aggregate: orderAggregate,
    tableName: process.env.ENTITY_TABLE_NAME,
  },
];

const pipelines = initializeFrom(RULES);
const { assemble } = initialize(pipelines);

export const handler = async (event) =>
  toPromise(assemble(fromDynamodb(event)));
```

The snapshot flavor automatically:
- Filters for `INSERT` or `MODIFY` events where `discriminator === aggregate.entityName` (the head record)
- Checks if the head record's `version` is a multiple of `snapshot.frequency`
- Rehydrates the full aggregate state
- Writes the snapshot (with `lastChangeSk`) via `putDynamoDB`

### 6. DynamoDB Schema

All records share a single DynamoDB table with composite keys `pk` (partition key) and `sk` (sort key).

#### Head Record

The head record is the entity's current summary, updated atomically with every change. It uses `sk = entityName` (e.g., `sk = 'order'`). Any fields returned by `toHeadItem` are projected onto the head record, making them queryable without rehydrating changes.

#### Change Records

Changes are stored with a timestamp-based sort key that ensures chronological ordering:

```js
{
  pk: 'order-123',
  sk: 'change|1709568000000|1709568001000|a1b2c3d4-...',
  discriminator: 'change',
  timestamp: 1709568000000,
  insertedAt: 1709568001000,
  eventType: 'order-submitted',
  commands: [
    { command: 'set', arguments: { status: 'submitted' } },
  ],
}
```

#### Snapshot Records

Snapshots use `sk = 'snapshot|{lastChangeSk}'` and store the full aggregate state at a point in time. Multiple snapshots can coexist for the same aggregate:

```js
{
  pk: 'order-123',
  sk: 'snapshot|change|1709568000000|1709568001000|a1b2c3d4-...',
  discriminator: 'snapshot',
  version: 10,
  lastChangeSk: 'change|1709568000000|1709568001000|a1b2c3d4-...',
  state: { status: 'placed', items: [...], total: 99.99 },
}
```

### 7. Using projectHeadFields

The `projectHeadFields` helper creates a `toHeadItem` function that picks specific fields from the aggregate state:

```js
import { projectHeadFields } from 'aws-lambda-stream-event-source';

const rule = {
  id: 'order-place',
  flavor: applyChange,
  eventType: 'place-order',
  aggregate: orderAggregate,
  toHeadItem: projectHeadFields(['status', 'total', 'customerName']),
};
```

### 8. Using projectAllHeadFields

If you want to project the entire aggregate state onto the head record, use `projectAllHeadFields`:

```js
import { projectAllHeadFields } from 'aws-lambda-stream-event-source';

const rule = {
  id: 'order-place',
  flavor: applyChange,
  eventType: 'place-order',
  aggregate: orderAggregate,
  toHeadItem: projectAllHeadFields(),
};
```

### 9. End-to-End Flow

#### Synchronous (REST API)

```
PUT /orders/:id
  -> executeCommand()
  -> TransactWrite (head + change + optional snapshot)
  |
  DynamoDB Stream fires
  |
  Trigger Lambda (existing cdc flavor from aws-lambda-stream)
  |
  Domain events -> EventBridge
  |
  Other services' materialize listeners
```

#### Asynchronous (Stream Pipeline)

```
Event arrives via Kinesis/EventBridge
  |
  applyChange flavor pipeline (toChangeData -> buildChangeRecord -> rehydrate -> transact)
  |
  DynamoDB Stream -> cdc -> EventBridge -> downstream materialization
```

In both cases, the existing `cdc` flavor from `aws-lambda-stream` picks up head record changes from the DynamoDB stream and publishes domain events downstream. No changes to existing CDC or materialize pipelines are needed.

## API Reference

### `defineAggregate(options)`

Creates an aggregate definition.

| Option | Type | Default | Description |
|---|---|---|---|
| `entityName` | `string` | required | Name used as `sk` and `discriminator` on the head record |
| `initialState` | `object` | `{}` | Starting state for new aggregates |
| `commands` | `object` | `{}` | REST command handlers: `commandType -> (state, command, context) => { commands: [...] }` |
| `customCommands` | `object` | `{}` | Custom commands for the change replay engine: `name -> (state, args) => newState` |
| `snapshot` | `object` | `{}` | `{ frequency: N }` to snapshot every N changes |
| `ttl` | `number` | `undefined` | TTL value applied to change and snapshot records |

Returns an aggregate definition with `applyChange(state, changeRecord)` and `applyChanges(state, changeRecords)` methods.

### `executeCommand(options)`

Executes a command against an aggregate with optimistic concurrency.

| Option | Type | Default | Description |
|---|---|---|---|
| `aggregate` | `object` | required | Aggregate definition from `defineAggregate` |
| `aggregateId` | `string` | required | The aggregate instance ID (becomes `pk`) |
| `command` | `object` | required | `{ type, ...payload }` |
| `connector` | `EventSourceConnector` | required | DynamoDB connector instance |
| `tableName` | `string` | `process.env.ENTITY_TABLE_NAME` | DynamoDB table name |
| `context` | `object` | `{}` | Passed as third argument to command handlers |
| `toHeadItem` | `function` | `() => ({})` | `(newState) => fieldsForHeadRecord` |
| `maxRetries` | `number` | `3` | Max retries on version conflict |

Returns `{ state, version, changeRecord }`.

### `loadAggregate(options)`

Rehydrates aggregate state from snapshot + changes.

| Option | Type | Description |
|---|---|---|
| `aggregate` | `object` | Aggregate definition |
| `aggregateId` | `string` | The aggregate instance ID |
| `connector` | `Connector` | DynamoDB connector instance |

Returns `{ state, version, changes, snapshot }`.

### `buildTransactWriteParams(options)`

Builds DynamoDB `TransactWriteItems` parameters. Used internally by `executeCommand` and the `applyChange` flavor, but available for custom use cases.

| Option | Type | Default | Description |
|---|---|---|---|
| `aggregate` | `object` | required | Aggregate definition |
| `aggregateId` | `string` | required | The aggregate instance ID |
| `currentVersion` | `number` | required | Current version (0 for new aggregates) |
| `changeRecord` | `object` | required | The change record DynamoDB item |
| `newState` | `object` | required | State after applying the change |
| `tableName` | `string` | required | DynamoDB table name |
| `headItem` | `object` | `{}` | Additional fields for head record update |

### `applyChange(rule)`

Stream pipeline flavor for async change processing. Returns a Highland through-function.

| Rule Field | Type | Default | Description |
|---|---|---|---|
| `id` | `string` | required | Pipeline ID |
| `flavor` | `function` | `applyChange` | The applyChange flavor function |
| `eventType` | `string\|RegExp\|string[]` | required | Event types to match |
| `aggregate` | `object` | required | Aggregate definition |
| `toAggregateId` | `function` | `defaultToAggregateId` | `(uow) => aggregateId` |
| `toChangeData` | `function` | `defaultToChangeData` | `(uow) => { commands: [...] }` |
| `toEventTimestamp` | `function` | `defaultToEventTimestamp` | `(uow) => epochMs` |
| `toReceivedTimestamp` | `function` | `defaultToReceivedTimestamp` | `(uow) => epochMs` |
| `toHeadItem` | `function` | `() => ({})` | `(newState, uow) => headFields` |
| `tableName` | `string` | `process.env.ENTITY_TABLE_NAME` | DynamoDB table name |
| `parallel` | `number` | `4` | Parallelism for async steps |
| `filters` | `function[]` | `undefined` | Content-based filter functions |

### `snapshot(rule)`

Stream pipeline flavor for reactive snapshots. Returns a Highland through-function.

| Rule Field | Type | Default | Description |
|---|---|---|---|
| `id` | `string` | required | Pipeline ID |
| `flavor` | `function` | `snapshot` | The snapshot flavor function |
| `aggregate` | `object` | required | Aggregate definition (must have `snapshot.frequency`) |
| `tableName` | `string` | `process.env.ENTITY_TABLE_NAME` | DynamoDB table name |
| `parallel` | `number` | `4` | Parallelism for async steps |

### Command Engine

| Export | Description |
|---|---|
| `applyCommand(state, cmd, aggregate)` | Apply a single command `{ command, arguments }` to state |
| `applyCommands(state, commands, aggregate)` | Apply an array of commands to state |
| `applyChanges(state, changeRecords, aggregate)` | Apply multiple change records in order |

### `EventSourceConnector`

Extends the base `aws-lambda-stream` DynamoDB `Connector` with `transactWrite(params, ctx)`.

### `transactWriteDynamoDB(opts)`

Highland through-function sink for transact writes. Reads `uow.transactRequest`, writes `uow.transactResponse`. Follows the same pattern as `updateDynamoDB` and `putDynamoDB` from the base library.

### Utilities

| Export | Description |
|---|---|
| `padTimestamp(epochMs)` | Zero-pads epoch millis to 13 digits |
| `toChangeSk(eventTs, receivedTs, uuid)` | Creates change sort key |
| `parseChangeSk(sk)` | Parses timestamps and uuid from change sort key |
| `toChangeRecord(opts)` | Builds a DynamoDB item for a change record |
| `generateChangeId(opts)` | Generates deterministic v5 UUID for a change |
| `toSnapshotRecord(opts)` | Builds a DynamoDB item for a snapshot record |
| `defaultToAggregateId(uow)` | Returns `uow.event.partitionKey` |
| `defaultToChangeData(uow)` | Returns `{ commands: [{ command: 'set', arguments: uow.event }] }` |
| `defaultToEventTimestamp(uow)` | Returns `uow.event.timestamp \|\| Date.now()` |
| `defaultToReceivedTimestamp(uow)` | Returns epoch millis from Kinesis `approximateArrivalTimestamp` |
| `projectHeadFields(fields)` | Returns a `toHeadItem` function that picks specific fields |
| `projectAllHeadFields()` | Returns a `toHeadItem` function that projects the entire state |
| `CHANGE_DISCRIMINATOR` | `'change'` |
| `CHANGE_PREFIX` | `'change'` |
| `SNAPSHOT_DISCRIMINATOR` | `'snapshot'` |
| `SNAPSHOT_PREFIX` | `'snapshot'` |
| `toSnapshotSk(lastChangeSk)` | Creates snapshot sort key from last change SK |
| `parseSnapshotSk(sk)` | Parses `lastChangeSk` from snapshot sort key |
