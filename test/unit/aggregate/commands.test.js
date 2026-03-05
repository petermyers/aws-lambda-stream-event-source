import 'mocha';
import { expect } from 'chai';

import { applyCommand, applyCommands, applyChanges } from '../../../src/aggregate/commands';

describe('aggregate/commands.js', () => {
  describe('applyCommand', () => {
    describe('set', () => {
      it('should merge arguments into state', () => {
        const state = { name: 'Old' };
        const result = applyCommand(state, { command: 'set', arguments: { name: 'New', status: 'active' } });
        expect(result).to.deep.equal({ name: 'New', status: 'active' });
      });
    });

    describe('increment', () => {
      it('should increment existing field', () => {
        const state = { count: 5 };
        const result = applyCommand(state, { command: 'increment', arguments: { field: 'count', value: 3 } });
        expect(result).to.deep.equal({ count: 8 });
      });

      it('should increment missing field from zero', () => {
        const state = {};
        const result = applyCommand(state, { command: 'increment', arguments: { field: 'count', value: 1 } });
        expect(result).to.deep.equal({ count: 1 });
      });
    });

    describe('decrement', () => {
      it('should decrement existing field', () => {
        const state = { count: 5 };
        const result = applyCommand(state, { command: 'decrement', arguments: { field: 'count', value: 2 } });
        expect(result).to.deep.equal({ count: 3 });
      });

      it('should decrement missing field from zero', () => {
        const state = {};
        const result = applyCommand(state, { command: 'decrement', arguments: { field: 'count', value: 1 } });
        expect(result).to.deep.equal({ count: -1 });
      });
    });

    describe('remove', () => {
      it('should remove field from state', () => {
        const state = { name: 'Test', status: 'active' };
        const result = applyCommand(state, { command: 'remove', arguments: { field: 'status' } });
        expect(result).to.deep.equal({ name: 'Test' });
      });
    });

    describe('merge', () => {
      it('should deep merge arguments into state', () => {
        const state = { address: { city: 'Portland', zip: '97201' } };
        const result = applyCommand(state, {
          command: 'merge',
          arguments: { address: { zip: '97202', state: 'OR' } },
        });
        expect(result).to.deep.equal({
          address: { city: 'Portland', zip: '97202', state: 'OR' },
        });
      });
    });

    describe('custom', () => {
      it('should delegate to custom command handler', () => {
        const aggregate = {
          customCommands: {
            'compute-total': (state, args) => ({ ...state, total: args.price * args.qty }),
          },
        };
        const result = applyCommand(
          {},
          { command: 'custom', arguments: { name: 'compute-total', price: 10, qty: 3 } },
          aggregate,
        );
        expect(result).to.deep.equal({ total: 30 });
      });

      it('should throw for unknown custom command', () => {
        expect(() => applyCommand({}, { command: 'custom', arguments: { name: 'missing' } }, {}))
          .to.throw('Unknown custom command: missing');
      });
    });

    describe('unknown command', () => {
      it('should throw for unknown built-in command', () => {
        expect(() => applyCommand({}, { command: 'bogus', arguments: {} }))
          .to.throw('Unknown command: bogus');
      });
    });
  });

  describe('applyCommands', () => {
    it('should apply multiple commands in order', () => {
      const commands = [
        { command: 'set', arguments: { name: 'Order' } },
        { command: 'increment', arguments: { field: 'count', value: 1 } },
      ];
      const result = applyCommands({}, commands);
      expect(result).to.deep.equal({ name: 'Order', count: 1 });
    });
  });

  describe('applyChanges', () => {
    it('should apply multiple change records in order', () => {
      const changes = [
        { commands: [{ command: 'set', arguments: { status: 'created' } }] },
        { commands: [{ command: 'set', arguments: { status: 'submitted' } }] },
        { commands: [{ command: 'increment', arguments: { field: 'version', value: 1 } }] },
      ];
      const result = applyChanges({}, changes);
      expect(result).to.deep.equal({ status: 'submitted', version: 1 });
    });
  });
});
