import 'mocha';
import { expect } from 'chai';

import {
  defaultToAggregateId,
  defaultToChangeData,
  defaultToEventTimestamp,
  defaultToReceivedTimestamp,
  projectHeadFields,
  projectAllHeadFields,
} from '../../../src/utils/transform';

describe('utils/transform.js', () => {
  describe('defaultToAggregateId', () => {
    it('should return partitionKey from event', () => {
      const uow = { event: { partitionKey: 'thing-123' } };
      expect(defaultToAggregateId(uow)).to.equal('thing-123');
    });
  });

  describe('defaultToChangeData', () => {
    it('should wrap event in set command', () => {
      const uow = { event: { type: 'thing-created', name: 'Test' } };
      const result = defaultToChangeData(uow);
      expect(result).to.deep.equal({
        commands: [{ command: 'set', arguments: { type: 'thing-created', name: 'Test' } }],
      });
    });
  });

  describe('defaultToEventTimestamp', () => {
    it('should return event timestamp when present', () => {
      const uow = { event: { timestamp: 1709568000000 } };
      expect(defaultToEventTimestamp(uow)).to.equal(1709568000000);
    });

    it('should fall back to Date.now when no timestamp', () => {
      const uow = { event: {} };
      const before = Date.now();
      const result = defaultToEventTimestamp(uow);
      const after = Date.now();
      expect(result).to.be.at.least(before);
      expect(result).to.be.at.most(after);
    });
  });

  describe('defaultToReceivedTimestamp', () => {
    it('should convert kinesis arrival timestamp to epoch millis', () => {
      const uow = {
        record: { kinesis: { approximateArrivalTimestamp: 1545084650.987 } },
      };
      expect(defaultToReceivedTimestamp(uow)).to.equal(1545084650987);
    });
  });

  describe('projectHeadFields', () => {
    it('should pick specified fields from state', () => {
      const picker = projectHeadFields(['name', 'status']);
      const result = picker({ name: 'Test', status: 'active', count: 5, internal: 'x' });
      expect(result).to.deep.equal({ name: 'Test', status: 'active' });
    });

    it('should return empty object when no fields match', () => {
      const picker = projectHeadFields(['missing']);
      const result = picker({ name: 'Test' });
      expect(result).to.deep.equal({});
    });
  });

  describe('projectAllHeadFields', () => {
    it('should project all fields from state', () => {
      const projector = projectAllHeadFields();
      const result = projector({ name: 'Test', status: 'active', count: 5 });
      expect(result).to.deep.equal({ name: 'Test', status: 'active', count: 5 });
    });

    it('should return a shallow copy, not the original reference', () => {
      const projector = projectAllHeadFields();
      const state = { name: 'Test' };
      const result = projector(state);
      expect(result).to.deep.equal(state);
      expect(result).to.not.equal(state);
    });
  });
});
