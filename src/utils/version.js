export const CHANGE_DISCRIMINATOR = 'change';
export const CHANGE_PREFIX = 'change';
export const SNAPSHOT_DISCRIMINATOR = 'snapshot';
export const SNAPSHOT_PREFIX = 'snapshot';

export const padTimestamp = (epochMs) => String(epochMs).padStart(13, '0');

export const toChangeSk = (eventTimestamp, receivedTimestamp, uuid) =>
  `${CHANGE_PREFIX}|${padTimestamp(eventTimestamp)}|${padTimestamp(receivedTimestamp)}|${uuid}`;

export const parseChangeSk = (sk) => {
  const parts = sk.split('|');
  return {
    eventTimestamp: Number(parts[1]),
    receivedTimestamp: Number(parts[2]),
    uuid: parts[3],
  };
};

export const toSnapshotSk = (lastChangeSk) =>
  `${SNAPSHOT_PREFIX}|${lastChangeSk}`;

export const parseSnapshotSk = (sk) => {
  const firstPipe = sk.indexOf('|');
  return {
    lastChangeSk: sk.substring(firstPipe + 1),
  };
};
