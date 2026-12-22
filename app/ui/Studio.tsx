import './studio.css';
import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

type Fields = Record<string, unknown>;
type Runner = (action: () => Promise<void>) => Promise<void>;
type Shared = { busy: boolean; run: Runner; message: (value: string) => void };
type Recipe = {
  [key: string]: unknown;
  asset_id: string;
  name: string;
  version_id: string;
  parent_version_id?: string;
  preset: string;
  duration_ms: number;
  hz?: number;
  bpm?: number;
  intensity?: number;
};
type Batch = {
  order: number;
  name: string;
  asset_id: string;
  type: string;
  count: number;
  retry_local?: Fields[];
  unconfirmed_paid?: number;
  batch_id: string;
  state: string;
  results?: {
    ok: boolean;
    name?: string;
    asset_id: string;
    version_id?: string;
    recipe?: Recipe;
    error?: string;
    data?: {
      asset_id?: string;
      error?: { code: string };
      version_id?: string;
      reason?: string;
      job_id?: string;
      state?: string;
    };
  }[];
};
const labels: Record<string, string> = {
  queued: '대기',
  running: '작업 중',
  confirming: '승인 요청 중',
  completed: '처리 완료',
  interrupted: '중단됨',
  needs_attention: '확인 필요',
  succeeded: '생성 완료',
};
const stamp = () =>
  'b-' + Date.now().toString(36) + '-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
export async function request(op: string, fields: Fields, read = false) {
  const reply = await invoke<{ ok: boolean; data: unknown; error?: { code: string } }>(
    read ? 'local_query' : 'library_write',
    { command: { protocol_version: 1, op, ...fields } },
  );
  if (!reply.ok) throw new Error(reply.error?.code || '요청 실패');
  return reply.data;
}
export function Connections({ busy, run, message }: Shared) {
  const [key, setKey] = useState('');
  const [state, setState] = useState<{ codex: boolean; openai: boolean }>();
  async function check() {
    setState(await invoke('connections'));
    message('로컬 로그인과 키 저장 여부를 확인했습니다.');
  }
  return (
    <section>
      <h2>Codex · OpenAI</h2>
      <div className="line">
        <span>
          Codex CLI · {state ? (state.codex ? 'ChatGPT 로그인됨' : '설치·로그인 확인 필요') : '미확인'}
        </span>
        <span>OpenAI · {state ? (state.openai ? '키 저장됨' : '키 없음') : '미확인'}</span>
        <button disabled={busy} onClick={() => run(check)}>
          연결 상태 확인
        </button>
      </div>
      <p className="note">
        Codex는 ChatGPT 로그인으로 합성 설정을 설계합니다. 음성 생성과 비교 평가에는 별도 OpenAI API 키가
        필요합니다.
      </p>
      <label>
        OpenAI API 키
        <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      <button
        disabled={busy || !key}
        onClick={() =>
          run(async () => {
            try {
              await invoke('openai_key', { key });
              await check();
            } finally {
              setKey('');
            }
          })
        }
      >
        키 저장
      </button>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            await invoke('openai_key', { key: null });
            setKey('');
            await check();
          })
        }
      >
        키 삭제
      </button>
      <details>
        <summary>FFmpeg 편집·분석 도구</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.currentTarget));
            void run(async () => {
              await request('audio.tools.set', data);
              message('도구 경로를 저장했습니다.');
            });
          }}
        >
          <fieldset disabled={busy}>
            <label>
              ffmpeg
              <input name="ffmpeg_path" required />
            </label>
            <label>
              ffprobe
              <input name="ffprobe_path" required />
            </label>
            <button>경로 저장</button>
          </fieldset>
        </form>
      </details>
    </section>
  );
}
type Draft = Record<string, string>;
const engines: Record<string, string> = {
  synth: '내장 합성',
  voice: 'OpenAI 음성',
  eleven: 'ElevenLabs',
  external: '외부 후보',
  evaluate: 'GPT 비교 평가',
};
const sounds: Record<string, string> = {
  click: 'UI 클릭',
  impact: '타격',
  magic: '마법',
  wind: '바람',
  loop: 'BGM 루프',
};
const failures: Record<string, string> = {
  approval_required: '사용자가 승인하지 않아 요청을 보내지 않았습니다.',
  asset_id_conflict:
    '기존 음원과 종류 또는 이름이 다릅니다. 새 음원으로 시작하거나 이름과 종류를 확인하세요.',
  candidate_parent_required: '기존 음원 연결에서 부모 버전을 입력하세요.',
  version_id_conflict: '이미 등록된 버전입니다. 라이브러리에서 확인하세요.',
  windows_required: 'Windows에서만 사용할 수 있습니다.',
};
const tones = { pluck: '플럭', bell: '벨', bass: '베이스', reed: '리드' };
const initial = (): Draft => ({
  mode: 'synth',
  preset: 'click',
  asset: stamp(),
  name: '',
  count: '3',
  eleven: 'sfx',
});
function restore(key: string) {
  const raw = localStorage.getItem(key);
  return raw ? (JSON.parse(raw) as Draft) : initial();
}
const numbers = (s: string) =>
  s
    .trim()
    .split(/[,\s]+/)
    .map(Number);
function options(values: Record<string, string>) {
  return Object.entries(values).map(([value, title]) => (
    <option key={value} value={value}>
      {title}
    </option>
  ));
}
function localBatch(d: Draft, duration: number, count: number) {
  const loop = d.preset === 'loop',
    wind = d.preset === 'wind';
  const controls: Fields = {
    preset: d.preset,
    duration_ms: duration,
    intensity: Number(d.intensity ?? 75),
    ...(loop
      ? {
          bpm: Number(d.bpm ?? 120),
          notes: numbers(d.notes ?? '60 67 72 74 63 67 70 67'),
          timbre: d.timbre ?? 'pluck',
        }
      : wind
        ? { texture: Number(d.texture ?? 50), seamless: d.seamless !== 'off' }
        : { hz: Number(d.hz ?? 660), decay: Number(d.decay ?? 100) }),
  };
  const fixed: Fields = {};
  for (const [field, value] of Object.entries(controls)) {
    if (d['lock_' + field]) fixed[field] = value;
  }
  const manual = Array.from({ length: count }, (_, i) => {
    const item: Fields = { ...controls, seed: i + 1 };
    if (loop) {
      if (!d.lock_notes) item.notes = (controls.notes as number[]).map((n) => Math.min(96, n + i));
      if (!d.lock_timbre)
        item.timbre = Object.keys(tones)[(Object.keys(tones).indexOf(String(controls.timbre)) + i) % 4];
    } else if (!wind && !d.lock_hz) item.hz = Math.min(4000, Number(controls.hz) * 2 ** (i / 12));
    if (!d.lock_intensity) item.intensity = Math.max(1, Number(controls.intensity) - (i % 3) * 4);
    return item;
  });
  return { fixed, manual };
}

export function Studio({
  project,
  busy,
  run,
  message,
  open,
  compare,
  resume,
}: Shared & {
  project: string;
  open: (id: string) => void;
  compare?: (asset: string, name?: string) => React.ReactNode;
  resume?: string;
}) {
  const key = 'studio.draft.' + project;
  const [d, set] = useState<Draft>(() => restore(key));
  const { mode, preset, asset, eleven } = d;
  const [batch, setBatch] = useState<Batch>();
  const [selected, setSelected] = useState('');
  const [list, setList] = useState<Batch[]>([]);
  const [next, setNext] = useState('');
  const [note, setNote] = useState('');
  const [poll, setPoll] = useState(0);
  const [designing, setDesigning] = useState(false);
  const generation = React.useRef(0);
  const watch = batch?.batch_id;
  const selectedName =
    batch?.results?.find((r) => r.asset_id === selected && r.name)?.name ||
    (selected === asset ? d.name : undefined);
  const readyIds =
    batch?.results
      ?.filter(
        (r) =>
          r.ok &&
          r.asset_id === selected &&
          r.version_id &&
          (!r.data?.job_id || r.data.state === 'succeeded'),
      )
      .map((r) => r.version_id!) || [];
  const count = ['external', 'evaluate'].includes(mode) ? 1 : Number(d.count);
  const duration = d.duration_ms ?? (preset === 'loop' ? '8000' : preset === 'wind' ? '5000' : '600');
  const AI = mode === 'synth' && !!d.prompt?.trim();
  const paid = ['voice', 'evaluate', 'eleven'].includes(mode);
  const change = (data: Draft) => {
    const updated = { ...d, ...data };
    localStorage.setItem(key, JSON.stringify(updated));
    set(updated);
  };
  const bind = (name: string, fallback = '') => ({
    name,
    value: d[name] ?? fallback,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      change({ [name]: e.target.value }),
  });
  function lock(name: string, fallback: string) {
    const id = 'lock_' + name;
    return {
      ...bind(name, fallback),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        change({
          [name]: e.target.value,
          [id]: '1',
          ...(name !== 'intensity' && name !== 'duration_ms' ? { lock_preset: '1' } : {}),
        }),
    };
  }
  function control(name: string, title: string, input: React.ReactNode) {
    const id = 'lock_' + name;
    const pinned = !!d[id];
    return (
      <div className="mix-field">
        <label>
          <span>{title}</span>
          {input}
        </label>
        <button
          type="button"
          aria-label={title + ' ' + (pinned ? '자동으로 전환' : '고정')}
          aria-pressed={pinned}
          onClick={() => {
            const edits: Draft = { [id]: pinned ? '' : '1' };
            if (name === 'preset' && pinned) {
              for (const k of ['hz', 'bpm', 'notes', 'timbre', 'texture', 'seamless', 'decay'])
                edits['lock_' + k] = '';
            } else if (!pinned && !['duration_ms', 'intensity'].includes(name)) edits.lock_preset = '1';
            change(edits);
          }}
        >
          {pinned ? '고정' : '자동'}
        </button>
      </div>
    );
  }
  function numeric(name: string, title: string, fallback: string, min: number, max: number) {
    return control(
      name,
      title,
      <input type="number" min={min} max={max} required {...lock(name, fallback)} />,
    );
  }
  function reset() {
    generation.current++;
    set(initial());
    localStorage.removeItem(key);
    setBatch(undefined);
    setSelected('');
    setNote('');
  }
  function show(b: Batch) {
    setBatch(b);
    const ready = b.results?.find((r) => r.ok && (!r.data?.job_id || r.data.state === 'succeeded'));
    setSelected((old) =>
      b.batch_id === watch && old ? old : ready?.asset_id || ready?.data?.asset_id || '',
    );
  }
  async function fetchBatch(id: string) {
    const seq = ++generation.current;
    const data = (await request('studio.get', { project_id: project, batch_id: id }, true)) as Batch;
    if (seq === generation.current) {
      show(data);
      setPoll(0);
      setNote('');
    }
  }
  useEffect(() => {
    if (!resume || !project) return;
    setBatch(undefined);
    setSelected('');
    void fetchBatch(resume).catch((e) => setNote(String(e)));
    return () => {
      generation.current++;
    };
  }, [resume, project]);
  useEffect(() => {
    if (!watch || !batch) return;
    const pending = batch.results?.some(
      (r) => r.data?.job_id && ['queued', 'running'].includes(r.data.state || ''),
    );
    if (!pending && !['queued', 'running', 'confirming'].includes(batch.state)) return;
    const timer = setTimeout(
      () => {
        void fetchBatch(watch).catch((e) => {
          setNote(String(e));
          setPoll((n) => n + 1);
        });
      },
      poll ? 3000 : 900,
    );
    return () => clearTimeout(timer);
  }, [batch, watch, project, poll]);
  async function history(after = '') {
    const page = (await request('studio.list', { project_id: project, after }, true)) as {
      items: Batch[];
      next_after: string;
    };
    setList(page.items.sort((a, b) => b.order - a.order));
    setNext(page.next_after);
  }
  async function queue(items: Fields[]) {
    const b = (await request('studio.submit', { project_id: project, batch_id: stamp(), items })) as Batch;
    generation.current++;
    show(b);
    message(
      items.some((x) => x.type !== 'synth')
        ? 'Windows 승인 창에서 작업과 예상 비용을 확인하세요.'
        : '제작 요청을 등록했습니다.',
    );
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void run(async () => {
      setNote('');
      if (mode === 'synth' && preset === 'loop' && (!AI || d.lock_notes)) {
        const sequence = numbers(d.notes ?? '60 67 72 74 63 67 70 67');
        if (sequence.length > 64 || sequence.some((n) => !Number.isInteger(n) || n < 24 || n > 96)) {
          throw new Error('세부 설정에서 24~96 사이의 MIDI 음표를 최대 64개까지 입력하세요.');
        }
      }
      const base = {
        asset_id: asset,
        name: d.name.trim(),
        ...(d.parent ? { parent_version_id: d.parent } : {}),
      };
      const id = stamp();
      if (mode === 'external') {
        await request('asset.candidate', {
          project_id: project,
          ...base,
          kind: d.kind || 'sfx',
          source_path: d.path,
          source_note: d.source,
          version_id: d.version || id,
        });
        generation.current++;
        setBatch(undefined);
        setSelected(asset);
        message('후보를 등록했습니다.');
        return;
      }
      let recipes: Fields[] = [];
      if (mode === 'synth') {
        const { fixed, manual } = localBatch(d, Number(duration), count);
        if (AI) {
          setDesigning(true);
          try {
            recipes = await invoke<Fields[]>('design', { prompt: d.prompt, count, fixed });
          } finally {
            setDesigning(false);
          }
          if (new Set(recipes.map((x) => x.preset === 'loop')).size > 1)
            throw new Error('효과음과 BGM이 섞였습니다. 소리 종류를 고정한 뒤 다시 시도하세요.');
        } else recipes = manual;
      }
      const items = Array.from({ length: count }, (_, i) => {
        const version_id = id + '-' + (i + 1);
        if (mode === 'evaluate')
          return {
            type: mode,
            asset_id: asset,
            text: d.evaluate,
            versions: d.versions.trim().split(/[,\s]+/),
          };
        if (mode === 'eleven')
          return {
            type: mode,
            job: {
              ...base,
              version_id,
              job_id: version_id,
              account_id: d.account,
              generation_kind: eleven,
              model_id: d[eleven + 'Model'] ?? models[eleven],
              text: d.elevenText,
              output_format: 'mp3_44100_128',
              reserve_credits: Number(d.credits),
              ...(eleven === 'tts'
                ? { voice_id: d.voice }
                : { duration_ms: Number(d[eleven + 'Length'] ?? (eleven === 'music' ? 15000 : 1500)) }),
              ...(eleven === 'music' ? { force_instrumental: true } : {}),
            },
          };
        if (mode === 'voice') return { ...base, type: 'voice', text: d.voiceText, version_id };
        return { ...recipes[i], ...base, type: 'synth', version_id };
      });
      await queue(items);
    });
  }
  const models: Draft = { sfx: 'eleven_text_to_sound_v2', music: 'music_v1', tts: 'eleven_multilingual_v2' };
  if (!project) return <section>프로젝트를 선택한 뒤 음원을 만들어 보세요.</section>;
  return (
    <div className="mix-desk">
      <section className="mix-setup">
        <div className="mix-row">
          <h2>제작 설정</h2>
          <button disabled={busy} onClick={reset}>
            ＋ 새 음원
          </button>
        </div>
        <form
          onSubmit={submit}
          onInvalid={(e) => {
            const details = (e.target as HTMLElement).closest('details');
            if (details) details.open = true;
          }}
        >
          <fieldset disabled={busy}>
            <label className="mix-side">
              제작 방식<select {...bind('mode')}>{options(engines)}</select>
            </label>
            {mode !== 'evaluate' && (
              <label className="mix-side">
                음원 이름
                <input {...bind('name')} required placeholder="예: 대검 휘두르기" />
              </label>
            )}
            {mode === 'synth' && (
              <>
                <label>
                  어떤 소리인가요? (선택)
                  <textarea
                    rows={2}
                    {...bind('prompt')}
                    placeholder="낮고 묵직한 금속 타격음. 끝에 짧게 울림을 남겨줘."
                  />
                </label>
                <p className="note">
                  {AI ? 'Codex로 설명과 고정값 전송 · 로그인 필요' : '설명을 비우면 오프라인에서 합성합니다.'}
                </p>
                {control(
                  'preset',
                  '소리 종류',
                  <select {...lock('preset', preset)}>{options(sounds)}</select>,
                )}
                {numeric('duration_ms', '길이 (ms)', duration, 50, 60000)}
                <details>
                  <summary>세부 설정</summary>
                  {numeric('intensity', '강도 (%)', '75', 1, 100)}
                  <p className="note">
                    직접 변경한 값은 고정됩니다. 소리 종류를 자동으로 풀면 종류별 설정도 자동으로 바뀝니다.
                  </p>
                  {preset === 'loop' ? (
                    <>
                      {control(
                        'timbre',
                        '음색',
                        <select {...lock('timbre', 'pluck')}>{options(tones)}</select>,
                      )}
                      {numeric('bpm', '템포 (BPM)', '120', 40, 240)}
                      {control(
                        'notes',
                        'MIDI 음표 (24~96)',
                        <input {...lock('notes', '60 67 72 74 63 67 70 67')} required />,
                      )}
                      <p className="note">루프 길이에 맞춰 박 수를 반올림합니다.</p>
                    </>
                  ) : preset === 'wind' ? (
                    <>
                      {numeric('texture', '바람 거칠기 (%)', '50', 0, 100)}
                      {control(
                        'seamless',
                        '반복 경계',
                        <select {...lock('seamless', 'on')}>
                          <option value="on">매끄럽게 연결</option>
                          <option value="off">페이드</option>
                        </select>,
                      )}
                    </>
                  ) : (
                    <>
                      {numeric('hz', '주파수 (Hz)', '660', 20, 4000)}
                      {numeric('decay', '감쇠 속도 (%)', '100', 20, 300)}
                    </>
                  )}
                </details>
              </>
            )}
            {mode === 'evaluate' && (
              <>
                <label>
                  자산 ID
                  <input {...bind('asset')} required />
                </label>
                <label>
                  후보 버전 ID
                  <input {...bind('versions')} required placeholder="2~8개, 쉼표로 구분" />
                </label>
                <label>
                  평가 기준
                  <textarea {...bind('evaluate')} required placeholder="짧고 명확한 타격음을 골라줘." />
                </label>
              </>
            )}
            {mode === 'external' && (
              <>
                <div className="mix-field">
                  <label>
                    파일 경로
                    <input required {...bind('path')} />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      run(async () => {
                        const path = await invoke<string | null>('choose_path', { folder: false });
                        if (path) change({ path });
                      })
                    }
                  >
                    찾아보기
                  </button>
                </div>
                <label>
                  출처
                  <input required {...bind('source')} />
                </label>
                <label>
                  종류
                  <select {...bind('kind', 'sfx')}>
                    {options({ sfx: '효과음', bgm: '배경음악', voice: '대사' })}
                  </select>
                </label>
                <label>
                  버전 ID
                  <input {...bind('version')} placeholder="자동 지정" />
                </label>
              </>
            )}
            {mode === 'eleven' && (
              <>
                <label>
                  계정 ID
                  <input required {...bind('account')} />
                </label>
                <label>
                  종류
                  <select {...bind('eleven')}>
                    {options({ sfx: '효과음', music: '음악', tts: '대사' })}
                  </select>
                </label>
                <label>
                  모델
                  <input {...bind(eleven + 'Model', models[eleven])} required />
                </label>
                {eleven === 'tts' ? (
                  <label>
                    음성 ID
                    <input {...bind('voice')} required />
                  </label>
                ) : (
                  <label>
                    길이 (ms)
                    <input
                      type="number"
                      min={eleven === 'music' ? 3000 : 500}
                      max={eleven === 'music' ? 600000 : 30000}
                      {...bind(eleven + 'Length', eleven === 'music' ? '15000' : '1500')}
                      required
                    />
                  </label>
                )}
                <label>
                  개별 예약 크레딧
                  <input type="number" min={1} required {...bind('credits')} />
                </label>
              </>
            )}
            {['voice', 'eleven'].includes(mode) && (
              <label>
                {mode === 'voice' ? '대사' : '요청문'}
                <textarea required {...bind(mode + 'Text')} />
              </label>
            )}
            {mode !== 'evaluate' && (
              <details>
                <summary>기존 음원 연결 · ID</summary>
                <label>
                  자산 ID
                  <input {...bind('asset')} required />
                </label>
                <label>
                  부모 버전
                  <input {...bind('parent')} placeholder="원본이 있을 때 입력" />
                </label>
              </details>
            )}
            {!['evaluate', 'external'].includes(mode) && (
              <label className="mix-side">
                후보 수<input type="number" required min="1" max="10" {...bind('count')} />
              </label>
            )}
            {paid && (
              <p className="note">
                Windows 승인 후 전송됩니다.{' '}
                {mode === 'evaluate'
                  ? '후보 음원과 평가 기준을 OpenAI에 보냅니다.'
                  : mode === 'voice'
                    ? 'OpenAI에서 AI 음성을 생성합니다.'
                    : 'ElevenLabs 크레딧이 차감됩니다.'}
              </p>
            )}
            <button className="primary">
              {designing
                ? 'Codex 설계 중…'
                : busy
                  ? '처리 중…'
                  : mode === 'evaluate'
                    ? '평가 후 자동 채택'
                    : mode === 'external'
                      ? '후보 등록'
                      : AI
                        ? 'Codex 설계 후 합성'
                        : '제작 요청'}
            </button>
          </fieldset>
        </form>
      </section>
      <div className="mix-results">
        {selected && compare && (
          <div key={selected + watch + batch?.state + batch?.results?.length}>
            {compare(selected, selectedName)}
          </div>
        )}
        <section>
          <div className="mix-row">
            <h2>제작 결과</h2>
            {selected && (
              <button disabled={busy} onClick={() => open(selected)}>
                라이브러리에서 비교
              </button>
            )}
          </div>
          {note && <p role="status">{note}</p>}
          {!batch && !selected && (
            <div className="mix-empty">
              <strong>첫 후보를 만들어 보세요</strong>
              <p>
                이름과 소리 종류만 정해도 바로 시작할 수 있어요.
                <br />
                결과를 들으면서 설정을 조절해 보세요.
              </p>
            </div>
          )}
          {batch && (
            <>
              <p role="status">
                {labels[batch.state] || batch.state} · {batch.results?.filter((r) => r.ok).length || 0}건 처리
              </p>
              {batch.results?.map((r, i) => (
                <div className="mix-item" key={i}>
                  {r.error && (
                    <p>
                      후보 {i + 1} · {failures[r.error] || r.error}
                    </p>
                  )}
                  {r.data?.error && <p>등록 보류 · {r.data.error.code}</p>}
                  {r.data?.reason && <p>AI 선택 이유 · {r.data.reason}</p>}
                  {r.data?.job_id && <p>ElevenLabs · {labels[r.data.state || ''] || r.data.state}</p>}
                  {r.recipe && (
                    <details>
                      <summary>
                        후보 {i + 1} · {sounds[r.recipe.preset]} · {r.recipe.duration_ms / 1000}초
                      </summary>
                      <p>
                        {r.recipe.hz && r.recipe.preset !== 'wind' && r.recipe.preset !== 'loop'
                          ? r.recipe.hz + ' Hz · '
                          : ''}
                        강도 {r.recipe.intensity ?? 75}%{' '}
                        {r.recipe.preset === 'loop' ? ' · ' + (r.recipe.bpm ?? 100) + ' BPM' : ''}
                      </p>
                      <button
                        disabled={busy}
                        onClick={() => {
                          const edits: Draft = {
                            mode: 'synth',
                            name: r.recipe!.name,
                            asset: r.recipe!.asset_id,
                            parent: r.recipe!.parent_version_id || '',
                            prompt: '',
                          };
                          for (const k of [
                            'preset',
                            'duration_ms',
                            'intensity',
                            'hz',
                            'decay',
                            'bpm',
                            'notes',
                            'timbre',
                            'texture',
                            'seamless',
                          ]) {
                            const value = r.recipe![k];
                            edits[k] = value == null ? '' : String(value);
                            if (value == null) delete edits[k];
                            else if (k === 'seamless') edits[k] = value ? 'on' : 'off';
                            edits['lock_' + k] = value == null ? '' : '1';
                          }
                          const next = { ...initial(), ...edits };
                          localStorage.setItem(key, JSON.stringify(next));
                          set(next);
                          message('선택한 제작 설정을 불러왔습니다.');
                        }}
                      >
                        이 설정으로 제작하기
                      </button>
                    </details>
                  )}
                </div>
              ))}
              {!!batch.unconfirmed_paid && (
                <p>
                  유료 작업 {batch.unconfirmed_paid}건의 처리 여부를 서비스에서 확인하세요. 자동으로 다시
                  요청하지 않습니다.
                </p>
              )}
              {!!batch.retry_local?.length && (
                <button disabled={busy} onClick={() => run(() => queue(batch.retry_local!))}>
                  중단된 내장 합성 {batch.retry_local.length}건 이어서 제작
                </button>
              )}
              <details>
                <summary>작업 상세</summary>
                <pre>{JSON.stringify(batch, null, 2)}</pre>
              </details>
              {Array.from(new Set(batch.results?.filter((r) => r.ok).map((r) => r.asset_id)))
                .filter(Boolean)
                .map(
                  (a) =>
                    a !== selected && (
                      <button key={a} onClick={() => setSelected(a!)}>
                        {a} 비교
                      </button>
                    ),
                )}
              {readyIds.length >= 2 && (
                <button
                  disabled={busy}
                  onClick={() => {
                    change({ mode: 'evaluate', asset: selected, versions: readyIds.slice(0, 8).join(', ') });
                    message('평가 기준을 입력하고 비교할 후보를 확인하세요.');
                  }}
                >
                  GPT 평가 준비
                </button>
              )}
            </>
          )}
        </section>
        <section>
          <div className="mix-row">
            <h2>제작 이력</h2>
            <button disabled={busy} onClick={() => run(() => history())}>
              목록 새로고침
            </button>
          </div>
          {list.map((b) => (
            <button
              key={b.batch_id}
              className="mix-history"
              disabled={busy}
              onClick={() => run(() => fetchBatch(b.batch_id))}
            >
              <span>
                {b.name || b.asset_id} · {engines[b.type] || b.type} {b.count}건
              </span>
              <small>{labels[b.state] || b.state}</small>
            </button>
          ))}
          {next && (
            <button disabled={busy} onClick={() => run(() => history(next))}>
              다음
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
