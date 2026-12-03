import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { BrowserHandoffField, BrowserHandoffInput } from '../../shared/browser-handoff';
import { ArrowDown, ArrowUp } from './icons';
import { Button } from './ui';

export type BrowserHandoffControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Queue = (input: BrowserHandoffInput) => void;

const unknown: BrowserHandoffField = { id: '', kind: 'text', label: '', host: '', value: '' };

const keyboards = {
  text: { type: 'text', inputMode: 'text' },
  password: { type: 'password', inputMode: 'text' },
  code: { type: 'text', inputMode: 'text' },
  email: { type: 'email', inputMode: 'email' },
  tel: { type: 'tel', inputMode: 'tel' },
  numeric: { type: 'text', inputMode: 'decimal' },
  url: { type: 'url', inputMode: 'url' },
} as const;

export function onTypingField(
  fields: readonly (readonly number[])[] | undefined,
  at: { x: number; y: number },
  slop: { x: number; y: number },
) {
  return Boolean(
    fields?.some(
      ([left, top, width, height]) =>
        at.x >= left - slop.x &&
        at.x <= left + width + slop.x &&
        at.y >= top - slop.y &&
        at.y <= top + height + slop.y,
    ),
  );
}

export function picked(field: BrowserHandoffField) {
  return field.kind === 'select' || field.kind === 'date';
}

export function BrowserHandoffPicker({
  field,
  control,
  queue,
  id,
  className,
  style,
}: {
  field: BrowserHandoffField;
  control: RefObject<BrowserHandoffControl | null>;
  queue: Queue;
  id?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [value, setValue] = useState(field.value);
  useEffect(() => setValue(field.value), [field.id, field.value]);
  useEffect(() => {
    try {
      (control.current as HTMLSelectElement | null)?.showPicker?.();
    } catch {}
  }, [field.id, control]);
  const shared = {
    id,
    className,
    style,
    value,
    'aria-label': field.label || field.host,
    onChange: (event: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => {
      setValue(event.currentTarget.value);
      queue({ type: 'choose', value: event.currentTarget.value });
    },
  };
  return field.kind === 'select' ? (
    <select {...shared} ref={control as RefObject<HTMLSelectElement | null>}>
      {(field.options ?? []).map((option, index) => (
        <option key={index} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  ) : (
    <input
      {...shared}
      ref={control as RefObject<HTMLInputElement | null>}
      type={field.inputType ?? 'date'}
      min={field.min || undefined}
      max={field.max || undefined}
    />
  );
}

function Typed({
  field,
  control,
  queue,
  id,
}: {
  field: BrowserHandoffField;
  control: RefObject<BrowserHandoffControl | null>;
  queue: Queue;
  id: string;
}) {
  const edited = useRef({ id: '', value: '', fresh: false });
  const kept = useRef(new Map<string, string>());
  const send = useRef(queue);
  send.current = queue;
  const initial = useRef(field.value);
  initial.current = field.value;
  const secret = field.kind === 'password' || field.kind === 'code';
  const kind = picked(field) ? 'text' : (field.kind as keyof typeof keyboards);
  const keyboard = field.multiline
    ? 'area'
    : `${kind}${field.digits ? ' digits' : ''}${field.masked ? ' masked' : ''}`;

  useLayoutEffect(() => {
    const element = control.current;
    if (!element) return;
    if (edited.current.id !== field.id) {
      const typed = edited.current.id ? '' : element.value;
      const value = secret ? (kept.current.get(field.id) ?? typed) : initial.current;
      edited.current = { id: field.id, value, fresh: true };
    }
    if (element.value !== edited.current.value) element.value = edited.current.value;
  }, [field.id, secret, keyboard, control]);

  useEffect(() => {
    const element = control.current;
    if (!element) return;
    const erase = (event: Event) => {
      if (!element.value && (event as InputEvent).inputType.startsWith('delete'))
        send.current({ type: 'key', key: 'Backspace' });
    };
    element.addEventListener('beforeinput', erase);
    return () => element.removeEventListener('beforeinput', erase);
  }, [keyboard, control]);

  function type(text: string) {
    for (const [index, line] of text.split('\n').entries()) {
      if (index) queue({ type: 'key', key: 'Enter' });
      if (line) queue({ type: 'text', text: line });
    }
  }

  function edit(typed: string) {
    const { value, fresh } = edited.current;
    const next = field.row ? typed.replace(/[^0-9A-Za-z]/g, '').slice(0, field.length) : typed;
    if (field.row && control.current && next !== typed) control.current.value = next;
    if (next === value) return;
    if (field.row) {
      queue({ type: 'code', text: next });
      edited.current = { id: field.id, value: next, fresh: false };
      kept.current.set(field.id, next);
      return;
    }
    const before = Array.from(value);
    const after = Array.from(next);
    let same = 0;
    while (same < before.length && same < after.length && before[same] === after[same]) same++;
    if (field.id && ((fresh && value) || before.length - same > 64)) {
      queue({ type: 'key', key: 'Control+a' });
      if (next) type(next);
      else queue({ type: 'key', key: 'Backspace' });
    } else {
      for (let index = same; index < before.length; index++)
        queue({ type: 'key', key: 'Backspace' });
      type(after.slice(same).join(''));
    }
    edited.current = { id: field.id, value: next, fresh: false };
    if (secret) kept.current.set(field.id, next);
  }

  function key(event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Tab' || (event.key === 'Enter' && !field.multiline)) {
      event.preventDefault();
      queue({ type: 'key', key: `${event.shiftKey ? 'Shift+' : ''}${event.key}` });
    }
  }

  const shared = {
    id,
    autoCapitalize: field.multiline ? 'sentences' : 'off',
    autoCorrect: 'off',
    spellCheck: false,
    onInput: (event: React.FormEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      edit(event.currentTarget.value),
    onKeyDown: key,
  } as const;
  return field.multiline ? (
    <textarea
      {...shared}
      key={keyboard}
      ref={control as RefObject<HTMLTextAreaElement | null>}
      rows={2}
    />
  ) : (
    <input
      {...shared}
      key={keyboard}
      ref={control as RefObject<HTMLInputElement | null>}
      type={field.masked ? 'password' : keyboards[kind].type}
      inputMode={field.digits ? 'numeric' : keyboards[kind].inputMode}
      autoComplete={kind === 'code' ? 'one-time-code' : 'off'}
      enterKeyHint="go"
    />
  );
}

export function BrowserHandoffFieldBar({
  field,
  control,
  queue,
}: {
  field: BrowserHandoffField | null;
  control: RefObject<BrowserHandoffControl | null>;
  queue: Queue;
}) {
  const id = useId();
  const bar = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false);
  const shown = field ?? unknown;

  useLayoutEffect(() => {
    const view = window.visualViewport;
    const element = bar.current;
    if (!view || !element) return;
    const place = () => {
      element.style.top = `${view.offsetTop + view.height}px`;
    };
    place();
    view.addEventListener('resize', place);
    view.addEventListener('scroll', place);
    return () => {
      view.removeEventListener('resize', place);
      view.removeEventListener('scroll', place);
    };
  }, []);

  return createPortal(
    <div
      className={`browser-handoff-field${field || typing ? '' : ' browser-handoff-field-idle'}`}
      ref={bar}
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
    >
      <label htmlFor={id}>
        <span>{shown.host}</span>
        {shown.label}
      </label>
      <div>
        {picked(shown) ? (
          <BrowserHandoffPicker
            key={shown.kind}
            field={shown}
            control={control}
            queue={queue}
            id={id}
          />
        ) : (
          <Typed field={shown} control={control} queue={queue} id={id} />
        )}
        {field &&
          !field.row &&
          (['Shift+Tab', 'Tab'] as const).map((key) => (
            <Button
              key={key}
              variant="ghost"
              size="icon"
              aria-label={key === 'Tab' ? 'Next field' : 'Previous field'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                queue({ type: 'key', key });
                control.current?.focus({ preventScroll: true });
              }}
            >
              {key === 'Tab' ? <ArrowDown size={16} /> : <ArrowUp size={16} />}
            </Button>
          ))}
      </div>
    </div>,
    document.body,
  );
}
