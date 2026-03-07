import pick from 'lodash/pick';

export const defaultToAggregateId = (uow) => uow.event.partitionKey;

export const defaultToChangeData = (uow) => ({
  commands: [{ command: 'set', arguments: uow.event }],
});

export const defaultToEventTimestamp = (uow) => uow.event.timestamp || Date.now();

export const defaultToReceivedTimestamp = (uow) =>
  Math.floor(uow.record.kinesis.approximateArrivalTimestamp * 1000);

export const projectHeadFields = (fields) => (newState) => pick(newState, fields);

export const projectAllHeadFields = () => (newState) => ({ ...newState });
