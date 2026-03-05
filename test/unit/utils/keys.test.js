import 'mocha';
import { expect } from 'chai';

import { toChangeRecord, toSnapshotRecord, generateChangeId } from '../../../src/utils/keys';

describe('utils/keys.js', () => {
  describe('generateChangeId', () => {
    it('should generate deterministic v5 uuid', () => {
      const params = {
        aggregateId: 'order-123',
        eventTimestamp: 1709568000000,
        receivedTimestamp: 1709568001000,
        commands: [{ command: 'set', arguments: { status: 'submitted' } }],
      };

      const id1 = generateChangeId(params);
      const id2 = generateChangeId(params);
      expect(id1).to.equal(id2);
      expect(id1).to.match(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });

    it('should produce different ids for different inputs', () => {
      const base = {
        aggregateId: 'order-123',
        eventTimestamp: 1709568000000,
        receivedTimestamp: 1709568001000,
        commands: [{ command: 'set', arguments: { status: 'submitted' } }],
      };

      const id1 = generateChangeId(base);
      const id2 = generateChangeId({ ...base, aggregateId: 'order-456' });
      expect(id1).to.not.equal(id2);
    });
  });

  describe('toChangeRecord', () => {
    it('should build change record', () => {
      const result = toChangeRecord({
        aggregateId: 'order-123',
        eventTimestamp: 1709568000000,
        receivedTimestamp: 1709568001000,
        uuid: 'abc-def',
        commands: [{ command: 'set', arguments: { status: 'submitted' } }],
        eventType: 'order-submitted',
      });

      expect(result).to.deep.equal({
        pk: 'order-123',
        sk: 'change|1709568000000|001709568001000|abc-def',
        discriminator: 'change',
        timestamp: 1709568000000,
        insertedAt: 1709568001000,
        eventType: 'order-submitted',
        commands: [{ command: 'set', arguments: { status: 'submitted' } }],
      });
    });

    it('should include ttl when provided', () => {
      const result = toChangeRecord({
        aggregateId: 'order-123',
        eventTimestamp: 1709568000000,
        receivedTimestamp: 1709568001000,
        uuid: 'abc-def',
        commands: [{ command: 'set', arguments: {} }],
        eventType: 'order-submitted',
        ttl: 1234567890,
      });

      expect(result.ttl).to.equal(1234567890);
    });

    it('should not include ttl when undefined', () => {
      const result = toChangeRecord({
        aggregateId: 'order-123',
        eventTimestamp: 1709568000000,
        receivedTimestamp: 1709568001000,
        uuid: 'abc-def',
        commands: [{ command: 'set', arguments: {} }],
        eventType: 'order-submitted',
      });

      expect(result).to.not.have.property('ttl');
    });
  });

  describe('toSnapshotRecord', () => {
    it('should build snapshot record with lastChangeSk', () => {
      const result = toSnapshotRecord({
        aggregateId: 'order-123',
        version: 10,
        lastChangeSk: 'change|1709568000000|001709568001000|abc-def',
        state: { status: 'shipped', count: 5 },
      });

      expect(result).to.deep.equal({
        pk: 'order-123',
        sk: 'snapshot|change|1709568000000|001709568001000|abc-def',
        discriminator: 'snapshot',
        version: 10,
        lastChangeSk: 'change|1709568000000|001709568001000|abc-def',
        state: { status: 'shipped', count: 5 },
      });
    });

    it('should include ttl when provided', () => {
      const result = toSnapshotRecord({
        aggregateId: 'order-123',
        version: 10,
        lastChangeSk: 'change|1709568000000|001709568001000|abc-def',
        state: {},
        ttl: 9999999,
      });

      expect(result.ttl).to.equal(9999999);
    });

    it('should not include ttl when undefined', () => {
      const result = toSnapshotRecord({
        aggregateId: 'order-123',
        version: 10,
        lastChangeSk: 'change|1709568000000|001709568001000|abc-def',
        state: {},
      });

      expect(result).to.not.have.property('ttl');
    });
  });
});
