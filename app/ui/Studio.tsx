import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

type Fields = Record<string, unknown>;
type Runner = (action: () => Promise<void>) => Promise<void>;
type Shared = { busy: boolean; run: Runner; message: (value: string) => void };
type Batch = {
  batch_id: string;
  state: string;
  results?: {
    ok: boolean;
    error?: string;
    data?: { version_id?: string; reason?: string; job_id?: string; state?: string };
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
export function Studio({
  project,
  busy,
  run,
  message,
  open,
}: Shared & { project: string; open: (id: string) => void }) {
  const [mode, setMode] = useState('synth');
  const [preset, setPreset] = useState('click');
  const [asset, setAsset] = useState('');
  const [eleven, setEleven] = useState('sfx');
  const [batch, setBatch] = useState<Batch>();
  const [list, setList] = useState<Batch[]>([]);
  const [next, setNext] = useState('');
  const [job, setJob] = useState('');
  const [progress, setProgress] = useState('');
  const [note, setNote] = useState('');
  const watch = batch?.batch_id;
  useEffect(() => {
    if (!watch || !['queued', 'running', 'confirming'].includes(batch.state)) return;
    let active = true;
    const id = setTimeout(() => {
      request('studio.get', { project_id: project, batch_id: watch }, true)
        .then((v) => {
          if (active) setBatch(v as Batch);
        })
        .catch((e) => {
          if (active) setNote(String(e));
        });
    }, 900);
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [batch, project, watch]);
  async function history(after = '') {
    const data = (await request('studio.list', { project_id: project, after }, true)) as {
      items: Batch[];
      next_after: string;
    };
    setList(data.items);
    setNext(data.next_after);
    message('제작 묶음을 조회했습니다.');
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(async () => {
      setNote('');
      setBatch(undefined);
      setProgress('');
      const base = { asset_id: asset, name: f.name, ...(f.parent ? { parent_version_id: f.parent } : {}) };
      const id = stamp(),
        count = Number(f.count || 1);
      if (mode === 'external') {
        await request('asset.candidate', {
          project_id: project,
          ...base,
          kind: f.kind,
          source_path: f.path,
          source_note: f.source,
          version_id: f.version,
        });
        setNote('외부 후보 등록 완료 · ' + f.version);
        message('후보를 등록했습니다.');
        return;
      }
      let recipes: Fields[] = [];
      if (mode === 'codex') {
        setNote('Codex가 제작 설정을 설계하고 있습니다…');
        try {
          recipes = await invoke<Fields[]>('design', { prompt: f.text, count });
        } finally {
          setNote('');
        }
      }
      const items = Array.from({ length: count }, (_, i) => {
        const version_id = id + '-' + (i + 1);
        if (mode === 'evaluate')
          return { type: mode, asset_id: asset, text: f.text, versions: f.versions.trim().split(/[,\s]+/) };
        if (mode === 'eleven')
          return {
            type: 'eleven',
            job: {
              ...base,
              version_id,
              job_id: version_id,
              account_id: f.account,
              generation_kind: eleven,
              model_id: f.model,
              text: f.text,
              output_format: 'mp3_44100_128',
              reserve_credits: Number(f.credits),
              ...(eleven === 'tts' ? { voice_id: f.voice } : { duration_ms: Number(f.duration) }),
              ...(eleven === 'music' ? { force_instrumental: true } : {}),
            },
          };
        if (mode === 'voice') return { ...base, type: 'voice', text: f.text, version_id };
        const recipe =
          mode === 'codex'
            ? recipes[i]
            : {
                preset,
                duration_ms: Number(f.duration),
                seed: i + 1,
                hz: Math.min(4000, Number(f.hz || 660) * 2 ** (i / 12)),
                ...(preset === 'loop'
                  ? {
                      bpm: Number(f.bpm),
                      notes: f.notes
                        .trim()
                        .split(/[,\s]+/)
                        .map((n) => Number(n) + i),
                    }
                  : {}),
              };
        return { ...recipe, ...base, type: 'synth', version_id };
      });
      setBatch((await request('studio.submit', { project_id: project, batch_id: id, items })) as Batch);
      message('요청을 등록했습니다. 유료 작업은 승인 창에서 확인하세요.');
    });
  }
  return (
    <section className="studio">
      <h2>새 작업</h2>
      {!project ? (
        <p>위에서 프로젝트를 선택하세요.</p>
      ) : (
        <>
          <form onSubmit={submit}>
            <fieldset disabled={busy}>
              <label>
                제작 방식
                <select
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value);
                    setNote('');
                  }}
                >
                  <option value="synth">내장 합성</option>
                  <option value="codex">Codex 설계 + 내장 합성</option>
                  <option value="external">외부 후보 등록</option>
                  <option value="voice">OpenAI · 한국어 음성</option>
                  <option value="evaluate">GPT · 비교 평가</option>
                  <option value="eleven">ElevenLabs</option>
                </select>
              </label>
              <label>
                자산 ID
                <input
                  required
                  value={asset}
                  onChange={(e) => setAsset(e.target.value)}
                  placeholder="sword-hit"
                />
              </label>
              {mode !== 'evaluate' && (
                <>
                  <label>
                    표시 이름
                    <input required name="name" placeholder="검격" />
                  </label>
                  <label>
                    부모 버전
                    <input name="parent" placeholder="원본이 있을 때 입력" />
                  </label>
                </>
              )}
              {mode === 'synth' && (
                <>
                  <label>
                    소리
                    <select value={preset} onChange={(e) => setPreset(e.target.value)}>
                      <option value="click">UI 클릭</option>
                      <option value="impact">타격</option>
                      <option value="magic">마법</option>
                      <option value="wind">바람</option>
                      <option value="loop">BGM 루프</option>
                    </select>
                  </label>
                  {preset === 'loop' ? (
                    <>
                      <label>
                        BPM
                        <input name="bpm" type="number" required min="40" max="240" defaultValue="120" />
                      </label>
                      <label>
                        MIDI 음표
                        <input name="notes" defaultValue="60 67 72 74 63 67 70 67" required />
                      </label>
                    </>
                  ) : (
                    preset !== 'wind' && (
                      <label>
                        주파수 Hz
                        <input name="hz" type="number" min="20" max="4000" required defaultValue="660" />
                      </label>
                    )
                  )}
                </>
              )}
              {mode === 'external' && (
                <>
                  <label>
                    파일 경로
                    <input name="path" required />
                  </label>
                  <label>
                    버전 ID
                    <input name="version" required />
                  </label>
                  <label>
                    출처
                    <input name="source" required />
                  </label>
                  <label>
                    종류
                    <select name="kind">
                      <option>sfx</option>
                      <option>bgm</option>
                      <option>voice</option>
                    </select>
                  </label>
                </>
              )}
              {mode === 'eleven' && (
                <>
                  <label>
                    계정 ID
                    <input name="account" required />
                  </label>
                  <label>
                    종류
                    <select value={eleven} onChange={(e) => setEleven(e.target.value)}>
                      <option value="sfx">효과음</option>
                      <option value="music">음악</option>
                      <option value="tts">대사</option>
                    </select>
                  </label>
                  <label>
                    모델
                    <input
                      key={eleven}
                      name="model"
                      required
                      defaultValue={
                        { sfx: 'eleven_text_to_sound_v2', music: 'music_v1', tts: 'eleven_multilingual_v2' }[
                          eleven
                        ]
                      }
                    />
                  </label>
                  {eleven === 'tts' && (
                    <label>
                      음성 ID
                      <input name="voice" required />
                    </label>
                  )}
                  <label>
                    개별 예약 크레딧
                    <input name="credits" type="number" min="1" required />
                  </label>
                </>
              )}
              {(mode === 'synth' || (mode === 'eleven' && eleven !== 'tts')) && (
                <label>
                  길이 ms
                  <input
                    key={mode + preset + eleven}
                    name="duration"
                    type="number"
                    min={mode === 'synth' ? 50 : eleven === 'music' ? 3000 : 500}
                    max={mode === 'synth' ? 60000 : eleven === 'music' ? 600000 : 30000}
                    defaultValue={
                      mode === 'synth'
                        ? preset === 'loop'
                          ? 8000
                          : preset === 'wind'
                            ? 5000
                            : 600
                        : eleven === 'music'
                          ? 15000
                          : 1500
                    }
                    required
                  />
                </label>
              )}
              {mode === 'evaluate' && (
                <label>
                  후보 버전 ID
                  <input name="versions" placeholder="v1, v2, v3" required />
                </label>
              )}
              {!['external', 'evaluate'].includes(mode) && (
                <label>
                  후보 수<input name="count" type="number" min="1" max="10" defaultValue="1" required />
                </label>
              )}
              {!['external', 'synth'].includes(mode) && (
                <label className="brief">
                  {mode === 'voice' ? '대사' : mode === 'evaluate' ? '평가 기준' : '요청문'}
                  <textarea
                    name="text"
                    rows={3}
                    required
                    placeholder={
                      mode === 'evaluate'
                        ? '짧고 선명한 검격음을 고르고 이유를 알려줘.'
                        : '제작할 소리나 대사를 입력하세요.'
                    }
                  />
                </label>
              )}
              <button className="primary">
                {busy
                  ? '처리 중…'
                  : mode === 'evaluate'
                    ? '평가 후 자동 채택'
                    : mode === 'external'
                      ? '후보 등록'
                      : '제작 요청'}
              </button>
            </fieldset>
          </form>
          <p className="note">
            OpenAI·ElevenLabs는 승인 후 호출합니다. 비교 평가 시 입력한 후보 음원이 OpenAI로 전송됩니다.
            생성된 음성은 AI 음성입니다.
          </p>
          {note && <p>{note}</p>}
          {asset && (
            <button disabled={busy} onClick={() => open(asset)}>
              라이브러리에서 비교
            </button>
          )}
          <hr />
          <div className="line">
            <h2>제작 이력</h2>
            <button disabled={busy} onClick={() => run(() => history())}>
              목록 새로고침
            </button>
            {next && <button onClick={() => run(() => history(next))}>다음</button>}
          </div>
          <div className="line">
            {list.map((b) => (
              <button
                key={b.batch_id}
                onClick={() =>
                  run(async () => {
                    setBatch(
                      (await request(
                        'studio.get',
                        { project_id: project, batch_id: b.batch_id },
                        true,
                      )) as Batch,
                    );
                    message('묶음 조회 완료');
                  })
                }
              >
                {b.batch_id} · {labels[b.state] || b.state}
              </button>
            ))}
          </div>
          {batch && (
            <>
              <p>
                <strong>{labels[batch.state] || batch.state}</strong> · {batch.batch_id}
              </p>
              {batch.results?.map((r, i) => (
                <p key={i}>
                  {i + 1}. {r.error || r.data?.version_id || r.data?.state} {r.data?.reason}{' '}
                  {r.data?.job_id && (
                    <button
                      onClick={() =>
                        run(async () => {
                          const j = (await request(
                            'job.get',
                            { project_id: project, job_id: r.data?.job_id },
                            true,
                          )) as { state: string; error?: string };
                          setJob(r.data!.job_id!);
                          setProgress(j.state + ' ' + (j.error || ''));
                          message('ElevenLabs 작업 상태 조회 완료');
                        })
                      }
                    >
                      ElevenLabs 상태 조회 · {r.data.job_id}
                    </button>
                  )}
                </p>
              ))}
              <details>
                <summary>작업 상세</summary>
                <pre>{JSON.stringify(batch, null, 2)}</pre>
              </details>
            </>
          )}
          {progress && (
            <p>
              {job} · {progress}
            </p>
          )}
        </>
      )}
    </section>
  );
}
