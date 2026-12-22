import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { request } from './Studio';
import './listen.css';

export type Track = { asset: string; version: string; name?: string; expectedSha256?: string };
type Marker = 'A' | 'B';
type Peaks = [number, number][];
const same = (a?: Track, b?: Track) => !!a && !!b && a.asset === b.asset && a.version === b.version;
const failure = (e: unknown) => (e instanceof Error ? e.message : String(e));
const errors: Record<string, string> = {
  preview_limit_16_mib: '미리듣기는 16 MiB 이하 파일만 가능합니다.',
  review_candidate_hash_mismatch: '검토 당시와 파일이 달라 재생하지 않았습니다.',
  preview_format_not_supported: '미리듣기에서 지원하지 않는 형식입니다.',
  asset_integrity_mismatch: '등록 당시와 파일이 다릅니다. 파일 상태를 확인하세요.',
  audio_integrity_mismatch: '파일을 불러오는 동안 변경되었습니다. 다시 확인하세요.',
  audio_tools_not_configured: '연결 설정에서 FFmpeg와 ffprobe 경로를 지정하세요.',
};
const describe = (e: unknown) => errors[failure(e)] || failure(e);
type Playback = {
  project: string;
  current?: Track;
  loading: boolean;
  playing: boolean;
  duration: number;
  play: (track: Track, queue?: Track[], autoplay?: boolean) => Promise<void>;
  toggle: () => void;
  pins: Partial<Record<Marker, Track>>;
  mark: (slot: Marker, track: Track) => void;
  queue: Track[];
  audio: React.RefObject<HTMLAudioElement | null>;
  setPlaying: (playing: boolean) => void;
  setDuration: (duration: number) => void;
  message: (value: string) => void;
  error: string;
  setError: (value: string) => void;
};
const Listening = createContext<Playback | null>(null);
export const useListen = () => useContext(Listening)!;

export function ListenProvider({
  project,
  message,
  children,
}: React.PropsWithChildren<Pick<Playback, 'project' | 'message'>>) {
  const audio = useRef<HTMLAudioElement>(null);
  const token = useRef(0);
  const [current, setCurrent] = useState<Track>();
  const [queue, setQueue] = useState<Track[]>([]);
  const [pins, setPins] = useState<Playback['pins']>({});
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      token.current++;
    },
    [],
  );
  function toggle() {
    const el = audio.current;
    if (!el?.getAttribute('src') || loading) return;
    if (!el.paused) el.pause();
    else
      void el.play().catch((e) => {
        if (e.name !== 'AbortError') setError('재생할 수 없습니다. 파일 형식을 확인하세요.');
      });
  }
  async function play(track: Track, list: Track[] = [track], autoplay = true) {
    const el = audio.current;
    if (!project || !el) return;
    const seq = ++token.current;
    el.pause();
    el.removeAttribute('src');
    el.load();
    setCurrent(track);
    setQueue(list.some((t) => same(t, track)) ? list : [track]);
    setPlaying(false);
    setDuration(0);
    setError('');
    setLoading(true);
    try {
      const src = await invoke<string>('audio_source', {
        projectId: project,
        assetId: track.asset,
        versionId: track.version,
        expectedSha256: track.expectedSha256,
      });
      if (seq !== token.current) return;
      el.src = src;
      setLoading(false);
      if (autoplay) await el.play();
    } catch (e) {
      if (seq !== token.current) return;
      setLoading(false);
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof DOMException ? '재생 버튼을 눌러 다시 시도하세요.' : describe(e));
    }
  }
  function mark(slot: Marker, track: Track) {
    setPins((old) => {
      const other = slot === 'A' ? 'B' : 'A';
      return {
        ...old,
        [slot]: same(old[slot], track) ? undefined : track,
        [other]: same(old[other], track) ? undefined : old[other],
      };
    });
  }
  return (
    <Listening.Provider
      value={{
        project,
        message,
        current,
        queue,
        pins,
        mark,
        play,
        toggle,
        playing,
        setPlaying,
        loading,
        duration,
        setDuration,
        audio,
        error,
        setError,
      }}
    >
      {children}
    </Listening.Provider>
  );
}

export function ListenButton({
  track,
  queue,
  children,
  label,
  onSelect,
  disabled,
}: React.PropsWithChildren<{
  track: Track;
  queue?: Track[];
  label?: string;
  disabled?: boolean;
  onSelect?: () => void;
}>) {
  const { current, playing, play, toggle, loading } = useListen();
  const active = same(track, current) && track.expectedSha256 === current?.expectedSha256;
  return (
    <button
      type="button"
      className="ls-play"
      disabled={disabled}
      aria-label={label}
      aria-pressed={active && playing}
      onClick={() => {
        onSelect?.();
        if (active && playing) toggle();
        else void play(track, queue);
      }}
    >
      {active && loading ? '준비 중' : active && playing ? 'Ⅱ 일시정지' : children || '▶ 듣기'}
    </button>
  );
}

// Decode only the current preview. The two pins retain IDs, never stale audio.
async function waveform(src: string): Promise<Peaks> {
  const raw = atob(src.slice(src.indexOf(',') + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const decoded = await new OfflineAudioContext(1, 1, 12000).decodeAudioData(bytes.buffer);
  const peaks: Peaks = Array.from({ length: 280 }, () => [0, 0]);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const point = peaks[Math.floor((i * peaks.length) / data.length)];
      point[0] = Math.min(point[0], data[i]);
      point[1] = Math.max(point[1], data[i]);
    }
  }
  return peaks;
}

function Wave({ points, progress = 0 }: { points: Peaks; progress?: number }) {
  return (
    <svg
      className="ls-wave"
      aria-label="음원 파형"
      role="img"
      viewBox={`0 0 ${points.length || 1} 100`}
      preserveAspectRatio="none"
    >
      <line x2={points.length || 1} y1="50" y2="50" stroke="#53615f" />
      {points.map(([lo, hi], i) => (
        <line
          key={i}
          x1={i + 0.5}
          x2={i + 0.5}
          y1={50 - Math.min(1, hi) * 49}
          y2={50 - Math.max(-1, lo) * 49}
          stroke={i < points.length * progress ? '#67e5c0' : '#85949d'}
          strokeWidth=".76"
        />
      ))}
    </svg>
  );
}

function clock(t: number) {
  const ticks = Math.round(t * 100);
  return Math.floor(ticks / 6000) + ':' + ((ticks % 6000) / 100).toFixed(2).padStart(5, '0');
}

export function Player() {
  const {
    audio,
    current,
    loading,
    playing,
    setPlaying,
    toggle,
    play,
    queue,
    pins,
    duration,
    setDuration,
    error,
    setError,
  } = useListen();
  const [mode, setMode] = useState<'single' | 'repeat' | 'auto'>('single');
  const [time, setTime] = useState(0);
  const [points, setPoints] = useState<Peaks>([]);
  const [large, setLarge] = useState(false);
  const [volume, setVolume] = useState(1);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setTime(audio.current?.currentTime || 0), 40);
    return () => clearInterval(id);
  }, [playing, audio]);
  const index = queue.findIndex((t) => same(t, current));
  function move(by: number) {
    const next = queue[index + by];
    if (next) void play(next, queue);
  }
  function compare(key: Marker) {
    const track = pins[key];
    if (track) void play(track, queue);
  }
  useEffect(() => {
    setTime(0);
    setPoints([]);
    const src = audio.current?.getAttribute('src');
    let stale = false;
    if (!loading && src)
      void waveform(src)
        .then((p) => {
          if (!stale) setPoints(p);
        })
        .catch(() => {
          /* Some playable codecs cannot be decoded by Web Audio. */
        });
    return () => {
      stale = true;
    };
  }, [current, loading, audio]);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (
        document.hidden ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.shiftKey ||
        !(e.target instanceof HTMLElement) ||
        e.target.closest('input,textarea,select,audio,dialog,[contenteditable=true],[role=dialog],[hidden]')
      )
        return;
      if (
        e.code === 'Space' &&
        current &&
        (!e.target.closest('button,summary,a') || e.target.closest('.ls-play,.ls-toggle'))
      )
        toggle();
      else if (e.code === 'ArrowLeft' && index > 0) move(-1);
      else if (e.code === 'ArrowRight' && index + 1 < queue.length) move(1);
      else if (e.code === 'KeyA' && pins.A) compare('A');
      else if (e.code === 'KeyB' && pins.B) compare('B');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });
  const currentLabel =
    current?.version === 'original'
      ? '원본'
      : queue.length > 1 && index >= 0
        ? '목록 ' + (index + 1) + ' / ' + queue.length
        : '선택한 음원';
  return (
    <div className={'ls-player' + (large ? ' is-large' : '')} role="region" aria-label="공통 플레이어">
      <audio
        ref={audio}
        preload="auto"
        loop={mode === 'repeat'}
        onLoadedMetadata={(e) =>
          setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)
        }
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          if (mode === 'auto') move(1);
        }}
        onError={() => {
          if (audio.current?.getAttribute('src')) setError('이 형식은 WebView2에서 재생할 수 없습니다.');
        }}
      />
      <div className="ls-track">
        <strong title={current?.name || current?.asset}>
          {current?.name || current?.asset || '미리듣기'}
        </strong>
        <small title={current?.version}>
          {loading ? '파일 확인 중…' : current ? currentLabel : '음원을 선택하세요'}
        </small>
      </div>
      <div className="ls-controls">
        <button disabled={index <= 0} onClick={() => move(-1)} title="이전 후보 (←)" aria-label="이전 후보">
          ❮
        </button>
        <button
          className="ls-toggle"
          disabled={!current || loading}
          onClick={() => (error && current ? void play(current, queue) : toggle())}
          title="재생 / 일시정지 (Space)"
          aria-label={playing ? '일시정지' : '재생'}
        >
          {playing ? 'Ⅱ' : '▶'}
        </button>
        <button
          disabled={index < 0 || index + 1 >= queue.length}
          onClick={() => move(1)}
          title="다음 후보 (→)"
          aria-label="다음 후보"
        >
          ❯
        </button>
      </div>
      <div className="ls-progress">
        {error ? (
          <span role="alert">{error}</span>
        ) : (
          <>
            <Wave points={points} progress={duration ? time / duration : 0} />
            <input
              type="range"
              aria-label="재생 위치"
              min={0}
              max={duration}
              step=".001"
              value={Math.min(time, duration)}
              disabled={!duration}
              onChange={(e) => {
                if (audio.current) audio.current.currentTime = e.target.valueAsNumber;
                setTime(e.target.valueAsNumber);
              }}
            />
          </>
        )}
      </div>
      <small className="ls-time">
        {clock(time)} / {clock(duration)}
      </small>
      <div className="ls-controls">
        {(['A', 'B'] as const).map((k) => (
          <button
            key={k}
            disabled={!pins[k]}
            aria-pressed={same(current, pins[k])}
            onClick={() => compare(k)}
            title={
              pins[k] ? `${k} 재생 · ${pins[k]!.asset} / ${pins[k]!.version}` : `후보에서 ${k}를 지정하세요`
            }
          >
            {k}
          </button>
        ))}
        <select aria-label="재생 방식" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="single">한 곡</option>
          <option value="auto">연속</option>
          <option value="repeat">반복</option>
        </select>
        <button aria-expanded={large} title="파형 확대 및 음량" onClick={() => setLarge(!large)}>
          {large ? '접기' : '확대'}
        </button>
      </div>
      {large && (
        <div className="ls-info">
          <label>
            음량{' '}
            <input
              type="range"
              min="0"
              max="1"
              step=".01"
              value={volume}
              onChange={(e) => {
                setVolume(e.target.valueAsNumber);
                if (audio.current) audio.current.volume = e.target.valueAsNumber;
              }}
            />
          </label>
          <small>Space 재생 · ← → 후보 이동 · A / B 비교 · 연속 재생은 현재 목록 끝에서 멈춥니다.</small>
        </div>
      )}
    </div>
  );
}

type Choice = { version_id?: string | null; reason?: string | null; path?: string | null };
type CompareProps = {
  asset: string;
  name?: string;
  versions: Record<string, string | number | null>[];
  chosen: Choice;
  onChosen: (v: Choice) => void;
  onVersion: (id: string) => void;
  refresh: () => void;
};
export function Compare({ asset, name, versions, chosen, onChosen, onVersion, refresh }: CompareProps) {
  const { project, pins, mark, current, message } = useListen();
  const [focus, setFocus] = useState('');
  const [saving, setSaving] = useState(false);
  const queue = versions
    .filter((v) => v.state === 'ready')
    .map((v) => ({ asset, name, version: String(v.version_id) }));
  const selected =
    queue.find((t) => t.version === focus) || queue.find((t) => t.version === chosen.version_id) || queue[0];
  function select(track: Track) {
    setFocus(track.version);
    onVersion(track.version);
  }
  async function choose(track: Track) {
    select(track);
    setSaving(true);
    try {
      const result = await request('asset.selected.set', {
        project_id: project,
        asset_id: asset,
        version_id: track.version,
      });
      onChosen(result as Choice);
      message('대표 버전을 지정했습니다. 다른 후보도 그대로 보관됩니다.');
    } catch (e) {
      message(describe(e));
    } finally {
      setSaving(false);
    }
  }
  let number = 0;
  return (
    <div className="ls-compare" aria-label="음원 비교">
      <div className="ls-heading">
        <strong>버전 비교</strong>
        <small>준비된 음원 {queue.length}개</small>
        <button type="button" onClick={refresh}>
          버전 새로고침
        </button>
      </div>
      {chosen.reason && <p className="ls-reason">선택 이유 · {chosen.reason}</p>}
      <div className="ls-cards">
        {versions.map((v) => {
          const original = v.role === 'original';
          const label = original ? '원본' : '후보 ' + ++number;
          const track = { asset, name, version: String(v.version_id) };
          const note = String(v.source_note || '');
          const method = note.startsWith('synth · ')
            ? '내장 합성'
            : note.startsWith('voice · ')
              ? 'OpenAI 음성'
              : note;
          const size = Number(v.bytes || 0);
          const sizeLabel =
            size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.ceil(size / 1024) + ' KB';
          const ready = v.state === 'ready';
          const active = chosen.version_id === track.version;
          return (
            <div className={'ls-row' + (same(selected, track) ? ' selected' : '')} key={track.version}>
              <ListenButton
                disabled={!ready}
                track={track}
                queue={queue}
                label={label + ' 듣기'}
                onSelect={() => select(track)}
              >
                {same(track, current) ? '▶ 다시' : '▶ 듣기'}
              </ListenButton>
              <button
                type="button"
                className="ls-title"
                aria-pressed={same(selected, track)}
                disabled={!ready}
                onClick={() => select(track)}
              >
                <strong>{label}</strong> {same(current, track) && <span className="ls-now">플레이어</span>}{' '}
                <small title={track.version}>
                  {String(v.extension || '').toUpperCase()} · {sizeLabel}
                </small>
                <small title={note}>{method}</small>
              </button>
              {ready ? (
                <div className="ls-controls">
                  {(['A', 'B'] as const).map((k) => (
                    <button
                      key={k}
                      aria-pressed={same(pins[k], track)}
                      title={label + ' 비교 ' + k + ' 지정 / 해제'}
                      aria-label={label + ' 비교 ' + k}
                      onClick={() => mark(k, track)}
                    >
                      {k}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="ls-represent"
                    disabled={active || saving}
                    aria-pressed={active}
                    onClick={() => void choose(track)}
                  >
                    {active ? '✓ 대표' : '대표 지정'}
                  </button>
                </div>
              ) : (
                <small>준비 중 · {v.state}</small>
              )}
            </div>
          );
        })}
      </div>
      {selected && <Edit key={asset} track={selected} refresh={refresh} />}
    </div>
  );
}

type AudioTask = {
  operation_id: string;
  state: string;
  phase: string;
  cancel_requested: boolean;
  error?: string;
  request: { asset_id: string; version_id: string; parent_version_id?: string };
  result?: {
    metadata?: { sample_rate: number; channels: number };
    metrics?: {
      duration_ms: number;
      sample_peak_dbfs: number | null;
      rms_dbfs: number | null;
      waveform: Peaks;
    };
  };
};
const states: Record<string, string> = {
  queued: '대기',
  processing: '진행 중',
  interrupted: '중단됨',
  failed: '실패',
  cancelled: '취소됨',
  succeeded: '완료',
  output_ready: '등록 대기',
};
const pending = (r?: AudioTask) => !!r && ['queued', 'processing'].includes(r.state);
function Edit({ track, refresh }: { track: Track; refresh: () => void }) {
  const { project, current, duration, message } = useListen();
  const [operation, setOperation] = useState('');
  const [task, setTask] = useState<AudioTask>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const { asset, version } = track;
  const latest = useRef(0);
  const matches = task?.request?.asset_id === asset && task?.request?.version_id === version;
  const metrics = matches && task?.state === 'succeeded' ? task.result?.metrics : undefined;
  const meta = task?.result?.metadata;
  const length = metrics?.duration_ms || (same(current, track) ? duration * 1000 : 0);
  const end = useRef<HTMLInputElement>(null);
  const [format, setFormat] = useState('wav_pcm_s16le');
  useEffect(
    () => () => {
      latest.current++;
    },
    [],
  );
  useEffect(() => {
    if (length && end.current && !end.current.value)
      end.current.value = String(Math.max(1, Math.floor(length)));
  }, [length, version]);
  function accept(next: AudioTask) {
    setTask(next);
    setNotice(next.error ? describe(next.error) : '');
  }
  async function read(id: string) {
    const seq = ++latest.current;
    try {
      const result = (await request(
        'audio.get',
        { project_id: project, operation_id: id },
        true,
      )) as AudioTask;
      if (seq !== latest.current) return;
      accept(result);
      if (
        result.state === 'succeeded' &&
        result.request.asset_id === asset &&
        !result.result?.metrics &&
        result.request.parent_version_id
      )
        refresh();
    } catch (e) {
      if (seq === latest.current) setNotice(describe(e));
    }
  }
  useEffect(() => {
    if (!pending(task) || !operation || busy || notice) return;
    const id = setTimeout(() => void read(operation), 750);
    return () => clearTimeout(id);
  }, [task, operation, busy, notice]);
  async function run(action: 'analyze' | 'edit', fields: Record<string, unknown>) {
    const id = (action === 'edit' ? 'edit-' : 'an-') + Date.now();
    setBusy(true);
    setNotice('');
    try {
      await request('audio.submit', {
        project_id: project,
        asset_id: asset,
        operation_id: id,
        action,
        ...fields,
        ...(action === 'edit' ? { parent_version_id: version, version_id: id } : { version_id: version }),
      });
      setOperation(id);
      setTask(undefined);
      message(action === 'edit' ? '원본을 보존하고 편집 후보를 만듭니다.' : '분석을 시작했습니다.');
      await read(id);
    } catch (e) {
      setNotice(describe(e));
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    latest.current++;
    setBusy(true);
    try {
      const result = await invoke<{ ok: boolean; data: AudioTask; error?: { code: string } }>(
        'cancel_audio',
        { projectId: project, operationId: operation },
      );
      if (!result.ok) throw new Error(result.error?.code || '취소 요청 실패');
      await read(operation);
    } catch (e) {
      setNotice(describe(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="ls-edit">
      <summary>기술 분석 및 편집</summary>
      <small>버전 ID · {version}</small>
      <p>연결 설정에서 FFmpeg와 ffprobe를 지정하세요. 편집한 음원은 새 후보로 저장됩니다.</p>
      <button
        disabled={busy || pending(task)}
        onClick={() =>
          void run('analyze', { waveform_bins: 192, silence_db: -48, silence_min_ms: 100, clip_level: 0.99 })
        }
      >
        기술 분석 요청
      </button>
      {metrics && (
        <figure>
          <Wave points={metrics.waveform} />
          <figcaption>
            {metrics.duration_ms.toFixed(1)} ms · {meta?.sample_rate} Hz · {meta?.channels} ch · 최대{' '}
            {metrics.sample_peak_dbfs?.toFixed(2) ?? '−∞'} dBFS · RMS {metrics.rms_dbfs?.toFixed(2) ?? '−∞'}{' '}
            dBFS
          </figcaption>
        </figure>
      )}
      <form
        key={version}
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          const span = Number(f.end_ms) - Number(f.start_ms);
          if (f.output_format === 'mp3_128k' && Number(f.sample_rate) > 48000) {
            setNotice('MP3는 48,000 Hz 이하를 선택하세요.');
            return;
          }
          if (span <= 0 || Number(f.fade_in_ms) + Number(f.fade_out_ms) > span) {
            setNotice('종료 시각은 시작 이후여야 하며 두 페이드의 합은 구간 길이 이하여야 합니다.');
            return;
          }
          void run(
            'edit',
            Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'output_format' ? v : Number(v)])),
          );
        }}
      >
        <fieldset disabled={busy || pending(task)}>
          <label>
            시작 ms
            <input name="start_ms" type="number" defaultValue={0} min="0" required />
          </label>
          <label>
            종료 ms
            <input ref={end} name="end_ms" type="number" min="1" required placeholder="듣기 후 자동 입력" />
          </label>
          <label>
            게인 dB
            <input name="gain_db" type="number" step=".1" defaultValue={0} min="-60" max="24" required />
          </label>
          <label>
            페이드 인 ms
            <input name="fade_in_ms" type="number" defaultValue={0} min="0" required />
          </label>
          <label>
            페이드 아웃 ms
            <input name="fade_out_ms" type="number" defaultValue={0} min="0" required />
          </label>
          <label>
            출력 형식
            <select name="output_format" value={format} onChange={(e) => setFormat(e.target.value)}>
              <option value="wav_pcm_s16le">WAV 16-bit</option>
              <option value="ogg_vorbis_q4">OGG Vorbis Q4</option>
              <option value="mp3_128k">MP3 128 kbps</option>
            </select>
          </label>
          <label>
            샘플레이트
            <select key={format} name="sample_rate" defaultValue="44100">
              {[8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000]
                .filter((n) => format !== 'mp3_128k' || n <= 48000)
                .map((n) => (
                  <option key={n} value={n}>
                    {n} Hz
                  </option>
                ))}
            </select>
          </label>
          <label>
            채널
            <select name="channels" defaultValue="2">
              <option value="1">모노</option>
              <option value="2">스테레오</option>
            </select>
          </label>
          <button className="primary">편집 후보 생성</button>
        </fieldset>
      </form>
      <div className="ls-job">
        <label>
          작업 ID
          <input
            disabled={busy}
            value={operation}
            onChange={(e) => {
              latest.current++;
              setOperation(e.target.value);
              setTask(undefined);
              setNotice('');
            }}
          />
        </label>
        <button disabled={busy || !operation} onClick={() => void read(operation)}>
          작업 상태 및 검사 결과 조회
        </button>
        <button
          disabled={
            busy || !task || task.cancel_requested || !(pending(task) || task.state === 'interrupted')
          }
          onClick={() => void cancel()}
        >
          취소 요청
        </button>
      </div>
      {notice && <p role="alert">{notice}</p>}
      {task && (
        <details>
          <summary>
            {states[task.state] || task.state} · {task.phase} {task.cancel_requested ? '· 취소 요청됨' : ''} ·
            작업 상세
          </summary>
          <pre>{JSON.stringify(task, null, 2)}</pre>
        </details>
      )}
    </details>
  );
}
