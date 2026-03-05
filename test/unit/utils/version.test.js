import 'mocha';
import { expect } from 'chai';

import {
  padTimestamp,
  toChangeSk,
  parseChangeSk,
  toSnapshotSk,
  parseSnapshotSk,
  CHANGE_DISCRIMINATOR,
  CHANGE_PREFIX,
  SNAPSHOT_DISCRIMINATOR,
  SNAPSHOT_PREFIX,
} from '../../../src/utils/version';

describe('utils/version.js', () => {
  describe('padTimestamp', () => {
    it('should pad small timestamp', () => {
      expect(padTimestamp(1000)).to.equal('0000000001000');
    });

    it('should handle typical epoch millis', () => {
      expect(padTimestamp(1709568000000)).to.equal('1709568000000');
    });

    it('should handle zero', () => {
      expect(padTimestamp(0)).to.equal('0000000000000');
    });
  });

  describe('toChangeSk', () => {
    it('should create change sort key', () => {
      const sk = toChangeSk(1709568000000, 1709568001000, 'abc-123');
      expect(sk).to.equal('change|1709568000000|1709568001000|abc-123');
    });
  });

  describe('parseChangeSk', () => {
    it('should parse change sort key', () => {
      const sk = 'change|1709568000000|1709568001000|abc-123';
      const result = parseChangeSk(sk);
      expect(result).to.deep.equal({
        eventTimestamp: 1709568000000,
        receivedTimestamp: 1709568001000,
        uuid: 'abc-123',
      });
    });

    it('should roundtrip with toChangeSk', () => {
      const sk = toChangeSk(1709568000000, 1709568001000, 'uuid-456');
      const parsed = parseChangeSk(sk);
      expect(parsed.eventTimestamp).to.equal(1709568000000);
      expect(parsed.receivedTimestamp).to.equal(1709568001000);
      expect(parsed.uuid).to.equal('uuid-456');
    });
  });

  describe('toSnapshotSk', () => {
    it('should create snapshot sort key from lastChangeSk', () => {
      const changeSk = 'change|1709568000000|001709568001000|abc-def';
      const sk = toSnapshotSk(changeSk);
      expect(sk).to.equal('snapshot|change|1709568000000|001709568001000|abc-def');
    });
  });

  describe('parseSnapshotSk', () => {
    it('should parse lastChangeSk from snapshot sort key', () => {
      const sk = 'snapshot|change|1709568000000|001709568001000|abc-def';
      const result = parseSnapshotSk(sk);
      expect(result).to.deep.equal({
        lastChangeSk: 'change|1709568000000|001709568001000|abc-def',
      });
    });

    it('should roundtrip with toSnapshotSk', () => {
      const changeSk = 'change|1709568000000|001709568001000|uuid-456';
      const snapshotSk = toSnapshotSk(changeSk);
      const parsed = parseSnapshotSk(snapshotSk);
      expect(parsed.lastChangeSk).to.equal(changeSk);
    });
  });

  describe('constants', () => {
    it('should export CHANGE_DISCRIMINATOR', () => {
      expect(CHANGE_DISCRIMINATOR).to.equal('change');
    });

    it('should export CHANGE_PREFIX', () => {
      expect(CHANGE_PREFIX).to.equal('change');
    });

    it('should export SNAPSHOT_DISCRIMINATOR', () => {
      expect(SNAPSHOT_DISCRIMINATOR).to.equal('snapshot');
    });

    it('should export SNAPSHOT_PREFIX', () => {
      expect(SNAPSHOT_PREFIX).to.equal('snapshot');
    });
  });
});
