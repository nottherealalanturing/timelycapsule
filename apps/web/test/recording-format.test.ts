import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatOfRecorded, pickRecordingFormat, recordingFileName, RECORDING_FORMATS } from '../src/lib/v2/recording-format';

const supports = (...types: string[]) => (type: string) => types.includes(type);

describe('pickRecordingFormat', () => {
  it('prefers MP4 whenever the browser can record it', () => {
    expect(pickRecordingFormat(supports('audio/mp4', 'audio/webm', 'audio/ogg'))).toEqual({ mime: 'audio/mp4', extension: 'm4a' });
    expect(pickRecordingFormat(supports('audio/mp4'))?.mime).toBe('audio/mp4');
  });

  it('falls back to WebM, then Ogg, in that order', () => {
    expect(pickRecordingFormat(supports('audio/webm', 'audio/ogg'))?.mime).toBe('audio/webm');
    expect(pickRecordingFormat(supports('audio/ogg'))).toEqual({ mime: 'audio/ogg', extension: 'ogg' });
  });

  it('returns null when none is supported, or when the browser cannot be asked', () => {
    expect(pickRecordingFormat(supports('audio/wav'))).toBeNull();
    expect(pickRecordingFormat(undefined)).toBeNull();
  });

  it('treats a browser that throws for a type as not supporting it and keeps looking', () => {
    const throwsForMp4 = (type: string) => {
      if (type === 'audio/mp4') throw new Error('nope');
      return type === 'audio/webm';
    };
    expect(pickRecordingFormat(throwsForMp4)?.mime).toBe('audio/webm');
  });
});

describe('formatOfRecorded', () => {
  it('reads the base type, ignoring codec parameters and case', () => {
    expect(formatOfRecorded('audio/webm;codecs=opus')?.extension).toBe('webm');
    expect(formatOfRecorded('Audio/MP4; codecs=mp4a.40.2')?.extension).toBe('m4a');
    expect(formatOfRecorded('audio/ogg;codecs=opus')?.extension).toBe('ogg');
  });

  it('never invents a label: empty, missing or unaccepted types give null', () => {
    expect(formatOfRecorded('')).toBeNull();
    expect(formatOfRecorded(undefined)).toBeNull();
    expect(formatOfRecorded('audio/x-m4a')).toBeNull();
    expect(formatOfRecorded('video/webm')).toBeNull();
  });
});

describe('labelling', () => {
  it('names the file with the extension that matches its type', () => {
    expect(recordingFileName({ mime: 'audio/mp4', extension: 'm4a' }, 123)).toBe('voice-recording-123.m4a');
    expect(recordingFileName({ mime: 'audio/webm', extension: 'webm' }, 123)).toBe('voice-recording-123.webm');
    expect(recordingFileName({ mime: 'audio/ogg', extension: 'ogg' }, 123)).toBe('voice-recording-123.ogg');
  });

  it('every format the recorder can produce is on the API media allow-list', () => {
    // apps/api is a separate deployable, so the allow-list is read as text rather than imported.
    const allowList = readFileSync(join(__dirname, '../../api/src/modules/media/mime.ts'), 'utf8');
    for (const format of RECORDING_FORMATS) expect(allowList).toContain(`'${format.mime}': 'audio'`);
  });
});
