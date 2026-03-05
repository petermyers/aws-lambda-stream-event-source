# Example: Order Service

A reference implementation demonstrating `aws-lambda-stream-event-source` in a serverless event-sourced architecture. Uses an order management domain with synchronous REST commands, asynchronous stream-based change processing, reactive snapshots, and CDC-based domain event publishing.

## Architecture

```
                    ┌─── REST API (synchronous) ───┐
                    │                               │
POST /orders/:id/place  →  executeCommand()         │
                    │       │                       │
                    │       ▼                       │
                    │  TransactWrite                │
                    │  (head + change + snapshot)   │
                    │       │                       │
                    └───────┼───────────────────────┘
                            │
                            ▼
                    DynamoDB Stream fires
                            │
              ┌─────────────┼──────────────┐
              │             │              │
              ▼             ▼              │
        trigger Lambda                     │
        ┌─────────────┐                    │
        │ snapshot rule│ writes snapshot   │
        │              │ every 10 changes  │
        ├─────────────┤                    │
        │ cdc rule     │ publishes domain  │
        │              │ events to bus     │
        └──────┬──────┘                    │
               │                           │
               ▼                           │
         EventBridge Bus                   │
               │                           │
               ▼                           │
         Kinesis s1 (fan-out)              │
               │                           │
               ▼                           │
     ┌─── listener Lambda ──┐             │
     │ (async changes)       │             │
     │                       │             │
     │ applyChange rules     │             │
     │ → toChangeData        │             │
     │ → buildChangeRecord   │             │
     │ → rehydrate & compute │             │
     │ → transactWrite       │─────────────┘
     └───────────────────────┘     (back to DynamoDB Stream)
```

## Stacks

### event-hub

Shared infrastructure for event routing:

- **EventBridge bus** -- central event bus for domain events
- **Kinesis stream (s1)** -- fan-out target for all non-fault events
- **EventBridge rule** -- routes bus events to the Kinesis stream, partitioned by `partitionKey`

### order-service

Three Lambda functions backed by a single DynamoDB table:

| Function | Source | Trigger | Purpose |
|----------|--------|---------|---------|
| **rest** | `src/rest/` | API Gateway | Synchronous command execution via HTTP |
| **listener** | `src/listener/` | Kinesis stream | Asynchronous change processing |
| **trigger** | `src/trigger/` | DynamoDB stream | Snapshot creation + CDC event publishing |

## Order Aggregate

Defined in `src/aggregates/order.js` using `defineAggregate`.

**State:**

```json
{
  "status": "new",
  "items": [],
  "total": 0,
  "customerName": ""
}
```

**REST Commands and resulting changes:**

| Command | Change Commands | Validation |
|---------|-----------------|------------|
| `place-order` | `set` (status, customerName, items, total) | -- |
| `add-item` | `set` (items) + `increment` (total) | -- |
| `cancel-order` | `set` (status, reason) | Cannot cancel if shipped |
| `ship-order` | `set` (status, trackingNumber) | Can only ship if placed |

**State transitions via built-in commands:**

| Change | Effect |
|--------|--------|
| `set { status: 'placed', ... }` | Shallow-merges fields into state |
| `increment { field: 'total', value: N }` | Adds N to total |
| `set { status: 'cancelled', reason }` | Updates status and adds reason |
| `set { status: 'shipped', trackingNumber }` | Updates status and adds tracking |

Snapshots are created every 10 changes. Records expire after 33 days.

## REST API

All endpoints are unsecured (no authorizer). Each uses `EventSourceConnector` to interact with DynamoDB.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/orders/:id` | Load current aggregate state and version |
| `POST` | `/orders/:id/place` | Place a new order |
| `POST` | `/orders/:id/add-item` | Add an item to an existing order |
| `POST` | `/orders/:id/cancel` | Cancel an order |
| `POST` | `/orders/:id/ship` | Ship an order |

**Example -- place an order:**

```bash
curl -X POST https://<api-url>/orders/order-123/place \
  -H 'Content-Type: application/json' \
  -d '{
    "customerName": "Jane Doe",
    "items": [
      { "name": "Widget", "price": 9.99, "quantity": 2 },
      { "name": "Gadget", "price": 24.99 }
    ]
  }'
```

**Response:**

```json
{
  "version": 1,
  "state": {
    "status": "placed",
    "customerName": "Jane Doe",
    "items": [
      { "name": "Widget", "price": 9.99, "quantity": 2 },
      { "name": "Gadget", "price": 24.99 }
    ],
    "total": 44.97
  }
}
```

## Listener Rules

The listener consumes Kinesis records that originate from EventBridge. Each rule uses the `applyChange` flavor, which transforms the incoming event into a change record containing built-in commands (like `set` and `increment`), then persists it atomically with the head record update.

Each rule provides a `toChangeData` function that maps the event payload into a `commands` array:

```js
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
}
```

**Event structures consumed by the listener:**

**place-order:**

```json
{
  "type": "place-order",
  "partitionKey": "order-123",
  "customerName": "Jane Doe",
  "items": [
    { "name": "Widget", "price": 9.99, "quantity": 2 }
  ]
}
```

**add-item:**

```json
{
  "type": "add-item",
  "partitionKey": "order-123",
  "item": { "name": "Gadget", "price": 24.99, "quantity": 1 }
}
```

**cancel-order:**

```json
{
  "type": "cancel-order",
  "partitionKey": "order-123",
  "reason": "Customer changed their mind"
}
```

**ship-order:**

```json
{
  "type": "ship-order",
  "partitionKey": "order-123",
  "trackingNumber": "1Z999AA10123456784"
}
```

The `partitionKey` field is used as the `aggregateId` (via the default `toAggregateId`). Each rule's `toChangeData` maps the event payload into built-in commands that are stored on the change record and replayed during rehydration.

The change record SK is generated deterministically from the event timestamp, Kinesis arrival timestamp, and a v5 UUID derived from the change content. This ensures idempotent processing -- if Kinesis retries the same record, the identical SK will fail the `attribute_not_exists(pk)` condition, preventing duplicates.

## Trigger Rules

The trigger Lambda processes DynamoDB stream events with two rules:

1. **order-snapshot** (`snapshot` flavor) -- When a head record is updated to a version that is a multiple of 10, rehydrates the aggregate and writes a snapshot record (with `lastChangeSk`) to reduce future replay cost.

2. **order-cdc** (`cdc` flavor) -- When a head record changes with an event type matching `order-(placed|cancelled|shipped)`, publishes the domain event to EventBridge for downstream consumers.

## Deploying

```bash
# Deploy the event hub first
cd event-hub
npx serverless deploy --stage dev

# Then deploy the order service
cd ../order-service
npm install
npx serverless deploy --stage dev
```

## Key Library Features Demonstrated

| Feature | Where |
|---------|-------|
| `defineAggregate` | `src/aggregates/order.js` |
| `executeCommand` (sync, with optimistic concurrency) | `src/rest/routes/order.js` |
| `loadAggregate` (state rehydration) | `src/rest/routes/order.js` |
| `applyChange` flavor (async stream processing) | `src/listener/rules.js` |
| `snapshot` flavor (reactive snapshots) | `src/trigger/rules.js` |
| `projectHeadFields` (head record projection) | `src/listener/rules.js` |
| `EventSourceConnector` (DynamoDB + transactWrite) | `src/rest/routes/order.js` |
| Built-in commands (`set`, `increment`) | `src/aggregates/order.js`, `src/listener/rules.js` |
| Deterministic change IDs (v5 UUID) | `src/listener/rules.js` (via `applyChange` flavor) |
