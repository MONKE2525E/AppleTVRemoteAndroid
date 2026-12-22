import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, type TextInput } from 'react-native';
import { appleTV } from '../appletv/client';
import { errorCode, failureMessage, isRokuControlCode } from '../appletv/deviceKinds';
import { useAppleTV } from '../appletv/useAppleTV';

/** Typing state for one connection. Replaced, never reused, when the connection changes. */
interface Session {
  id: string;
  rokuId?: string;
  active: boolean;
  /** Text waiting for the request in flight. */
  pending: { text: string; round: number } | null;
  running: boolean;
  /** Close once the queue is empty. */
  closing: boolean;
  /** Text already on the Roku, for the field opened in `sentRound`. */
  sent: string;
  sentRound: number;
  round: number;
  /**
   * The Apple TV re-reports the text from before each of our edits, so its
   * snapshots trail what was typed. Holds the latest text plus every value
   * known to be stale: the original text and each earlier edit.
   */
  typed: { text: string; stale: Set<string> } | null;
}

const createSession = (id: string, rokuId?: string): Session => ({
  id, rokuId, active: true, pending: null, running: false, closing: false, sent: '', sentRound: 0, round: 0, typed: null,
});

export interface TextEntry {
  /** The TV can take text now. */
  available: boolean;
  open: boolean;
  /** Closing, but the last letters are still on their way. */
  finishing: boolean;
  error: string | null;
  value: string;
  inputRef: React.RefObject<ComponentRef<typeof TextInput> | null>;
  show: () => void;
  close: () => void;
  onChangeText: (text: string) => void;
}

interface Options {
  enabled: boolean;
  roku: boolean;
  rokuSessionId?: string;
  /** Typing starts over when this changes. */
  sessionId: string;
}

/**
 * Mirrors a text field on the phone into the one focused on the TV.
 * Apple TVs replace the whole field with each send, so only the latest text matters.
 * Rokus take key presses, so each send is the difference from the last one.
 */
export function useTextEntry({ enabled, roku, rokuSessionId, sessionId }: Options): TextEntry {
  const { textInput } = useAppleTV();
  const [open, setOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const session = useRef<Session>(null as never);
  session.current ??= createSession(sessionId, rokuSessionId);

  useEffect(() => {
    if (session.current.id !== sessionId || !session.current.active) {
      session.current = createSession(sessionId, rokuSessionId);
      setOpen(false);
      setFinishing(false);
      setError(null);
      setValue('');
    }
    const current = session.current;
    return () => {
      current.active = false;
      current.pending = null;
    };
  }, [sessionId, rokuSessionId]);

  const drain = async (s: Session) => {
    if (s.running) return;
    s.running = true;
    try {
      while (s.active && s.pending) {
        const { text, round } = s.pending;
        s.pending = null;
        if (!roku) {
          await appleTV.sendText(text, true);
          continue;
        }
        if (s.sentRound !== round) {
          s.sent = '';
          s.sentRound = round;
        }
        const next = Array.from(text);
        const previous = Array.from(s.sent);
        let common = 0;
        while (common < previous.length && common < next.length && previous[common] === next[common]) common++;
        const suffix = next.slice(common).join('');
        if (previous.length > common || suffix) {
          if (!s.rokuId) throw new Error('Roku session unavailable');
          await appleTV.sendRokuEdit(s.rokuId, previous.length - common, suffix);
        }
        s.sent = text;
      }
    } catch (e) {
      // Stop here: queued text must not be re-sent to a Roku that refused it.
      s.pending = null;
      s.closing = false;
      if (s.active) {
        const code = errorCode(e);
        setFinishing(false);
        setError(isRokuControlCode(code)
          ? `${failureMessage(code, null)} Turn on Control by mobile apps, then reopen the keyboard.`
          : 'Text may be incomplete. Check your Roku before trying again.');
      }
    }
    s.running = false;
    if (s.active && s.closing) {
      s.closing = false;
      setFinishing(false);
      setOpen(false);
    }
  };
  const send = (text: string) => {
    const s = session.current;
    s.pending = { text, round: s.round };
    drain(s).catch(() => {});
  };

  const tvText = textInput.current ?? '';
  const tvFocused = textInput.focused;
  // The field lost focus on the TV (submitted, cancelled, navigated away), so there is nothing left to type into.
  useEffect(() => {
    if (roku || tvFocused) return;
    setOpen(false);
    session.current.typed = null;
    // A queued value must not land in the next field.
    session.current.pending = null;
  }, [roku, tvFocused]);

  // The TV can move straight to another field without reporting a loss of focus.
  // Text we didn't produce means a different field: drop queued edits and adopt it.
  useEffect(() => {
    const s = session.current;
    if (!tvFocused || !s.typed || tvText === s.typed.text || s.typed.stale.has(tvText)) return;
    s.typed = null;
    s.pending = null;
    setValue(tvText);
  }, [tvText, tvFocused]);

  const show = () => {
    const s = session.current;
    if (roku) {
      s.round++;
      setError(null);
      setValue('');
    } else if (s.typed?.stale.has(tvText)) {
      setValue(s.typed.text);
    } else {
      s.typed = null;
      setValue(tvText);
    }
    setOpen(true);
  };
  const close = () => {
    const s = session.current;
    inputRef.current?.blur();
    Keyboard.dismiss();
    if (roku && s.running) {
      s.closing = true;
      setFinishing(true);
      return;
    }
    setOpen(false);
  };
  const onChangeText = (text: string) => {
    const s = session.current;
    if (s.closing || error) return;
    setValue(text);
    if (!roku) {
      const stale = s.typed?.stale ?? new Set([tvText]);
      if (s.typed) stale.add(s.typed.text);
      s.typed = { text, stale };
    }
    send(text);
  };

  return { available: enabled && (roku || tvFocused), open: enabled && open, finishing, error, value, inputRef, show, close, onChangeText };
}
