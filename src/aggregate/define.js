import { applyCommands, applyChanges } from './commands';

export const defineAggregate = ({
  entityName,
  initialState = {},
  commands = {},
  customCommands = {},
  snapshot = {},
  ttl,
}) => {
  const aggregate = {
    entityName,
    initialState,
    commands,
    customCommands,
    snapshot,
    ttl,
  };

  aggregate.applyChange = (state, changeRecord) =>
    applyCommands(state, changeRecord.commands, aggregate);

  aggregate.applyChanges = (state, changeRecords) =>
    applyChanges(state, changeRecords, aggregate);

  return aggregate;
};
