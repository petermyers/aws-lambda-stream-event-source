import { v5 as uuidv5 } from 'uuid';

import { toChangeSk, CHANGE_DISCRIMINATOR, toSnapshotSk, SNAPSHOT_DISCRIMINATOR } from './version';

const V5_NAMESPACE = 'b2f5ff47-3f46-4d8f-9c2a-8e7a1c3d5b90';

export const generateChangeId = ({ aggregateId, eventTimestamp, receivedTimestamp, commands }) =>
  uuidv5(`${aggregateId}|${eventTimestamp}|${receivedTimestamp}|${JSON.stringify(commands)}`, V5_NAMESPACE);

export const toChangeRecord = ({ aggregateId, eventTimestamp, receivedTimestamp, uuid, commands, eventType, ttl }) => ({
  pk: aggregateId,
  sk: toChangeSk(eventTimestamp, receivedTimestamp, uuid),
  discriminator: CHANGE_DISCRIMINATOR,
  timestamp: eventTimestamp,
  insertedAt: receivedTimestamp,
  eventType,
  commands,
  ...(ttl !== undefined ? { ttl } : {}),
});

export const toSnapshotRecord = ({ aggregateId, version, lastChangeSk, state, ttl }) => ({
  pk: aggregateId,
  sk: toSnapshotSk(lastChangeSk),
  discriminator: SNAPSHOT_DISCRIMINATOR,
  version,
  lastChangeSk,
  state,
  ...(ttl !== undefined ? { ttl } : {}),
});
