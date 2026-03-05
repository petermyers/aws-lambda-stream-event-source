import 'mocha';
import { expect } from 'chai';

import { defineAggregate } from '../../../src/aggregate/define';

describe('aggregate/define.js', () => {
  const aggregate = defineAggregate({
    entityName: 'order',
    initialState: { status: '', count: 0 },
    commands: {
      'submit-order': (state, command) => ({
        commands: [{ command: 'set', arguments: { status: 'submitted', name: command.name } }],
      }),
    },
    customCommands: {
      'compute-total': (state, args) => ({ ...state, total: args.price * args.qty }),
    },
    snapshot: { frequency: 5 },
    ttl: 33,
  });

  it('should return aggregate definition with all fields', () => {
    expect(aggregate.entityName).to.equal('order');
    expect(aggregate.initialState).to.deep.equal({ status: '', count: 0 });
    expect(aggregate.commands).to.have.key('submit-order');
    expect(aggregate.customCommands).to.have.key('compute-total');
    expect(aggregate.snapshot).to.deep.equal({ frequency: 5 });
    expect(aggregate.ttl).to.equal(33);
  });

  it('should provide applyChange method', () => {
    const state = { status: '', count: 0 };
    const changeRecord = {
      commands: [{ command: 'set', arguments: { status: 'submitted' } }],
    };
    const result = aggregate.applyChange(state, changeRecord);
    expect(result).to.deep.equal({ status: 'submitted', count: 0 });
  });

  it('should provide applyChanges method', () => {
    const state = { status: '', count: 0 };
    const changes = [
      { commands: [{ command: 'set', arguments: { status: 'created' } }] },
      { commands: [{ command: 'increment', arguments: { field: 'count', value: 1 } }] },
    ];
    const result = aggregate.applyChanges(state, changes);
    expect(result).to.deep.equal({ status: 'created', count: 1 });
  });

  it('should support custom commands via applyChange', () => {
    const state = { status: 'created' };
    const changeRecord = {
      commands: [{ command: 'custom', arguments: { name: 'compute-total', price: 10, qty: 3 } }],
    };
    const result = aggregate.applyChange(state, changeRecord);
    expect(result).to.deep.equal({ status: 'created', total: 30 });
  });

  it('should use default values', () => {
    const minimal = defineAggregate({ entityName: 'minimal' });
    expect(minimal.initialState).to.deep.equal({});
    expect(minimal.commands).to.deep.equal({});
    expect(minimal.customCommands).to.deep.equal({});
    expect(minimal.snapshot).to.deep.equal({});
    expect(minimal.ttl).to.be.undefined;
  });
});
