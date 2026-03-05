import omit from 'lodash/omit';
import merge from 'lodash/merge';

const BUILT_IN = {
  set: (state, args) => ({ ...state, ...args }),
  increment: (state, args) => ({ ...state, [args.field]: (state[args.field] || 0) + args.value }),
  decrement: (state, args) => ({ ...state, [args.field]: (state[args.field] || 0) - args.value }),
  remove: (state, args) => omit(state, args.field),
  merge: (state, args) => merge({}, state, args),
};

export const applyCommand = (state, { command, arguments: args }, aggregate = {}) => {
  if (command === 'custom') {
    const handler = aggregate.customCommands && aggregate.customCommands[args.name];
    if (!handler) {
      throw new Error(`Unknown custom command: ${args.name}`);
    }
    return handler(state, args);
  }

  const handler = BUILT_IN[command];
  if (!handler) {
    throw new Error(`Unknown command: ${command}`);
  }
  return handler(state, args);
};

export const applyCommands = (state, commands, aggregate) =>
  commands.reduce((s, cmd) => applyCommand(s, cmd, aggregate), state);

export const applyChanges = (state, changeRecords, aggregate) =>
  changeRecords.reduce((s, record) => applyCommands(s, record.commands, aggregate), state);
