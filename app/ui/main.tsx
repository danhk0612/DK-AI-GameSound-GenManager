import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import './style.css';
import { Studio, Connections, request } from './Studio';
import { Compare, ListenButton, ListenProvider, Player } from './Listen';

type Reply = { ok: boolean; data?: unknown; error?: { code: string } };
type Item = Record<string, string | number | null>;
type Project = { project_id: string; name: string };
type Library = { legacy: boolean; root: string; folders: string[]; count: number };
type Asset = { asset_id: string; name: string; kind: string; folder: string; tags: string[] };
type Batch = {
  batch_id: string;
  state: string;
  name?: string;
  asset_id?: string;
  count: number;
  type: string;
  order: number;
};
type Issue = { asset_id: string; version_id: string; path: string; reason: string; matches: string[] };
type Review = {
  project_id: string;
  review_id: string;
  state: string;
  snapshot: { candidate: { asset_id: string; version_id: string; sha256: string }; summary: string };
};
type Shared = {
  project: string;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  message: (s: string) => void;
};
const screens = ['프로젝트 홈', '음원 제작', '라이브러리', '작업 현황', '검토 기록', '연결 설정'] as const;
type Screen = (typeof screens)[number];
const labels: Record<string, string> = {
  running: '제작 중',
  queued: '대기 중',
  completed: '완료',
  interrupted: '중단됨',
  confirming: '승인 대기',
  needs_attention: '확인 필요',
  pending: '검토 대기',
  withdrawn: '철회됨',
  sfx: '효과음',
  voice: '대사',
  bgm: '배경음악',
  synth: '내장 합성',
  eleven: 'ElevenLabs',
  evaluate: 'AI 평가',
};
const paths = [
  'M3 10 12 3l9 7v10H4V10 M9 20v-7h6v7',
  'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  'M3 6h7l2 2h9v12H3z M3 11h18',
  'M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10',
  'M5 12l5 5 9-10 M20 12a9 9 0 1 1-6-8',
  'M9 3v5m6-5v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  'M3 8v8m5-13v18m5-15v12m5-9v6m4-5v4',
  'M12 5v14M5 12h14',
  'M4 13v6h16v-6M12 3v12m-5-5 5 5 5-5',
  'M6 9l6 6 6-6',
  'M20 6v6h-6M20 12a8 8 0 1 0-2 6',
];
function Icon({ n }: { n: number }) {
  return (
    <svg
      aria-hidden="true"
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[n]} />
    </svg>
  );
}
async function query<T>(op: string, fields: Record<string, unknown> = {}) {
  return (await request(op, fields, true)) as T;
}
// The protocol limits responses by bytes as well as row count.
async function rows<T>(op: string, fields: Record<string, unknown> = {}) {
  const all: T[] = [];
  let after = '';
  do {
    const page = await query<{ items: T[]; next_after?: string }>(op, { ...fields, after });
    all.push(...page.items);
    after = page.next_after || '';
  } while (after);
  return all;
}
function describe(error: unknown) {
  const code = error instanceof Error ? error.message : String(error);
  const errors: Record<string, string> = {
    project_id_conflict: '같은 ID의 프로젝트가 있습니다. 다른 ID를 입력하세요.',
    workspace_conflict: '작업공간에 다른 프로젝트가 있습니다. 다른 폴더를 선택하세요.',
    workspace_overlaps_app: '프로그램 폴더 밖에서 작업공간을 선택하세요.',
    asset_integrity_mismatch: '파일이 변경되었습니다. 라이브러리의 연결 상태를 확인하세요.',
    preview_limit_16_mib: '미리듣기는 파일당 16 MiB까지 가능합니다.',
    library_confirmation_required: '확인을 취소했습니다. 파일은 변경되지 않았습니다.',
    library_target_exists: '이동할 위치에 파일이 있습니다. 다른 폴더를 선택하세요.',
    library_match_invalid: '파일이 달라졌습니다. 다시 검사하세요.',
    invalid_library_path: '폴더 이름을 확인하세요. 폴더 구분에는 / 기호를 사용하세요.',
    invalid_tags: '태그는 24개까지, 각 태그는 64바이트까지 입력할 수 있습니다.',
    project_busy: '작업이 끝난 뒤 다시 시도하세요.',
    file_io_error: '파일 또는 폴더를 열 수 없습니다. 경로와 사용 권한을 확인하세요.',
    invalid_id: 'ID에는 영문 소문자와 숫자, 밑줄, 하이픈을 사용하세요.',
  };
  return errors[code] || code;
}
function SuggestForm({
  project,
  busy,
  run,
  done,
}: {
  project?: string;
  busy: boolean;
  run: Shared['run'];
  done: (id: string) => Promise<void>;
}) {
  const isFile = !!project;
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [edited, setEdited] = useState<string>();
  const [suffix] = useState(() => crypto.getRandomValues(new Uint32Array(1))[0].toString(36));
  const id =
    edited ??
    (name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) ||
      (isFile ? 'sound-' : 'game-') + suffix);
  function pick() {
    void run(async () => {
      const chosen = await invoke<string | null>('choose_path', { folder: !isFile });
      if (!chosen) return;
      setPath(chosen);
      if (isFile && !name)
        setName(
          chosen
            .split(/[\\/]/)
            .pop()!
            .replace(/\.[^.]+$/, ''),
        );
    });
  }
  return (
    <form
      className="setup"
      onSubmit={(e) => {
        e.preventDefault();
        const fields = Object.fromEntries(new FormData(e.currentTarget));
        void run(async () => {
          if (project)
            await request('asset.import', { ...fields, project_id: project, version_id: 'original' });
          else await request('project.create', fields);
          await done(id);
        });
      }}
    >
      <fieldset disabled={busy}>
        <legend>{isFile ? '원본 가져오기' : '새 프로젝트 만들기'}</legend>
        <p className="note">
          {isFile
            ? '선택한 원본은 그대로 두고 프로젝트에 사본을 만듭니다.'
            : '작업공간 안에 프로젝트 전용 폴더가 생성됩니다.'}
        </p>
        <div className="pathRow">
          <label>
            {isFile ? '파일 경로' : '작업공간 경로'}
            <input
              name={isFile ? 'source_path' : 'workspace'}
              required
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder={isFile ? '음원 파일 선택' : '기존 폴더 선택'}
            />
          </label>
          <button type="button" onClick={pick}>
            <Icon n={2} />
            찾아보기
          </button>
        </div>
        <div className="pair">
          <label>
            {isFile ? '표시 이름' : '프로젝트 이름'}
            <input
              name="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isFile ? '대검 휘두르기' : '나의 첫 게임'}
            />
          </label>
          <label>
            {isFile ? '자산 ID' : '프로젝트 ID'}
            <input
              required
              name={isFile ? 'asset_id' : 'project_id'}
              pattern="[a-z0-9_\-]{1,64}"
              value={id}
              onChange={(e) => setEdited(e.target.value)}
              title="영문 소문자, 숫자, 밑줄과 하이픈 1~64자"
            />
          </label>
        </div>
        {isFile && (
          <div className="pair">
            <label>
              종류
              <select name="kind">
                <option value="sfx">효과음</option>
                <option value="bgm">배경음악</option>
                <option value="voice">캐릭터 음성</option>
              </select>
            </label>
            <label>
              출처
              <input name="source_note" required defaultValue="직접 가져오기" />
            </label>
          </div>
        )}
        <button className="primary">{isFile ? '원본 등록' : '프로젝트 만들기'}</button>
      </fieldset>
    </form>
  );
}

function Versions({ project, asset, name, message, run, busy }: Shared & { asset: string; name?: string }) {
  const [versions, setVersions] = useState<Item[]>([]);
  const [version, setVersion] = useState('');
  const [chosen, setChosen] = useState<{
    version_id?: string | null;
    reason?: string | null;
    path?: string | null;
  }>({});
  const [history, setHistory] = useState<Item[]>([]);
  const [details, setDetails] = useState('');
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let current = true;
    const ids = { project_id: project, asset_id: asset };
    void rows<Item>('asset.versions', ids)
      .then((v) => {
        if (current) setVersions(v);
      })
      .catch((e) => {
        if (current) message(describe(e));
      });
    void query<typeof chosen>('asset.selected.get', ids)
      .then((c) => {
        if (current) setChosen(c);
      })
      .catch((e) => {
        if (current) message(describe(e));
      });
    return () => {
      current = false;
    };
  }, [asset, project, rev]);
  useEffect(() => {
    setHistory([]);
    setDetails('');
  }, [version]);
  return (
    <div className="versions">
      {name && <h3 className="mix-name">{name}</h3>}
      <Compare
        asset={asset}
        name={name || asset}
        versions={versions}
        chosen={chosen}
        onChosen={setChosen}
        onVersion={setVersion}
        refresh={() => setRev((n) => n + 1)}
      />
      {version && (
        <details>
          <summary>선택 버전 이력</summary>
          <p>
            자산 ID · {asset}　버전 ID · {version}
          </p>
          <button
            disabled={busy}
            onClick={() =>
              run(async () =>
                setHistory(
                  await rows('asset.history', { project_id: project, asset_id: asset, version_id: version }),
                ),
              )
            }
          >
            이력 조회
          </button>
          <ul>
            {history.map((row) => (
              <li key={String(row.cursor)}>
                <button
                  onClick={() =>
                    run(async () => {
                      const op =
                        row.kind === 'review'
                          ? 'review.get'
                          : row.kind === 'generation'
                            ? 'job.get'
                            : 'audio.get';
                      const idKey =
                        row.kind === 'review'
                          ? 'review_id'
                          : row.kind === 'generation'
                            ? 'job_id'
                            : 'operation_id';
                      setDetails(
                        JSON.stringify(await query(op, { project_id: project, [idKey]: row.id }), null, 2),
                      );
                    })
                  }
                >
                  {row.kind} · {row.id} · {row.state}
                </button>
              </li>
            ))}
          </ul>
          {details && <pre>{details}</pre>}
        </details>
      )}
    </div>
  );
}

function Recovery({
  issues,
  refresh,
  project,
  run,
  busy,
  message,
}: Shared & { issues: Issue[]; refresh: () => Promise<void> }) {
  if (!issues.length) return null;
  const paths = issues.flatMap((i) => i.matches.map((path) => path.toLowerCase()));
  const count = issues.filter(
    (i) =>
      i.reason === 'missing' &&
      i.matches.length === 1 &&
      paths.indexOf(i.matches[0].toLowerCase()) === paths.lastIndexOf(i.matches[0].toLowerCase()),
  ).length;
  return (
    <section className="alert">
      <h2>연결 확인이 필요한 파일 {issues.length}개</h2>
      <p>기존 파일과 내용이 같은 경로를 표시합니다. 위치를 확인한 뒤 연결하세요.</p>
      {count > 1 && (
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const result = (await request('library.relink_group', { project_id: project })) as {
                relinked: number;
              };
              await refresh();
              message(result.relinked + '개 파일을 다시 연결했습니다.');
            })
          }
        >
          일치 항목 {count}개 일괄 연결
        </button>
      )}
      {issues.map((issue) => (
        <details key={issue.path}>
          <summary>
            {issue.asset_id} · {issue.version_id} —{' '}
            {issue.reason === 'changed' ? '내용 변경' : '기존 위치에 없음'}
          </summary>
          <p>기존 위치 · {issue.path}</p>
          {issue.matches.length === 0 && (
            <p>같은 파일을 찾지 못했습니다. 원래 파일을 작업공간에 복원하고 다시 검사하세요.</p>
          )}
          {issue.matches.map((path) => (
            <div className="between" key={path}>
              <span>{path}</span>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await request('library.relink', {
                      project_id: project,
                      asset_id: issue.asset_id,
                      version_id: issue.version_id,
                      path,
                    });
                    await refresh();
                    message('파일을 다시 연결했습니다.');
                  })
                }
              >
                이 위치로 다시 연결
              </button>
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}

function LibraryView(
  props: Shared & {
    library: Library;
    refresh: () => Promise<void>;
    initial: string;
    issues: Issue[];
    revision: number;
  },
) {
  const { project, busy, run, message, library, refresh, initial, revision } = props;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selected, select] = useState(initial);
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState('');
  const [kind, setKind] = useState('');
  const [tag, setTag] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [show, setShow] = useState(30);
  useEffect(() => {
    let active = true;
    void rows<Asset>('asset.list', { project_id: project })
      .then((data) => {
        if (active) setAssets(data);
      })
      .catch((e) => {
        if (active) message(describe(e));
      });
    return () => {
      active = false;
    };
  }, [project, revision]);
  const active = assets.find((x) => x.asset_id === selected);
  const tags = [...new Set(assets.flatMap((a) => a.tags || []))].sort();
  const filtered = assets.filter(
    (a) =>
      (!kind || a.kind === kind) &&
      (!folder || a.folder === folder || a.folder?.startsWith(folder + '/')) &&
      (!tag || a.tags?.includes(tag)) &&
      [a.name, a.asset_id, ...(a.tags || [])].join(' ').toLowerCase().includes(search.toLowerCase().trim()),
  );
  const reset = () => {
    setShow(30);
    select('');
  };
  return (
    <>
      <Recovery {...props} />
      <section aria-label="사운드">
        <div className="between">
          <h2>음원 {filtered.length}개</h2>
          <button disabled={busy} onClick={() => run(refresh)}>
            <Icon n={10} />
            다시 검사
          </button>
        </div>
        <div className="filters">
          <input
            type="search"
            aria-label="음원 검색"
            placeholder="이름, ID 또는 태그 검색"
            value={search}
            onChange={(e) => {
              reset();
              setSearch(e.target.value);
            }}
          />
          <select
            aria-label="폴더 필터"
            value={folder}
            onChange={(e) => {
              reset();
              setFolder(e.target.value);
            }}
          >
            <option value="">전체 폴더</option>
            {library.folders.map((f) => (
              <option key={f} value={f}>
                {f.replaceAll('/', ' › ')}
              </option>
            ))}
          </select>
          <select
            aria-label="종류 필터"
            value={kind}
            onChange={(e) => {
              reset();
              setKind(e.target.value);
            }}
          >
            <option value="">모든 종류</option>
            {['sfx', 'bgm', 'voice'].map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
          <select
            aria-label="태그 필터"
            value={tag}
            onChange={(e) => {
              reset();
              setTag(e.target.value);
            }}
          >
            <option value="">전체 태그</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>
        </div>
        <details>
          <summary>새 폴더 만들기</summary>
          <form
            className="line"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await request('library.folder', { project_id: project, folder: newFolder.trim() });
                setNewFolder('');
                await refresh();
                message('폴더를 만들었습니다.');
              });
            }}
          >
            <input
              aria-label="새 폴더 경로"
              value={newFolder}
              required
              placeholder="효과음/전투"
              onChange={(e) => setNewFolder(e.target.value)}
            />
            <button disabled={busy}>폴더 만들기</button>
          </form>
          <p className="note">하위 폴더는 / 로 구분합니다. 저장 위치 · {library.root}</p>
        </details>
        {active && (
          <div className="selectedFile">
            <div className="between">
              <h2>{active.name}</h2>
              <button onClick={() => select('')}>목록으로</button>
            </div>
            <details key={[active.asset_id, active.folder, active.tags].join(':')}>
              <summary>
                {active.folder} · {active.tags?.map((t) => '#' + t).join(' ') || '태그 없음'}　/　분류 변경
              </summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fields = new FormData(e.currentTarget);
                  const tags = [
                    ...new Set(
                      String(fields.get('tags'))
                        .split(',')
                        .map((v) => v.trim().replace(/^#/, ''))
                        .filter(Boolean),
                    ),
                  ];
                  void run(async () => {
                    const moved = (await request('library.set', {
                      project_id: project,
                      asset_id: active.asset_id,
                      folder: fields.get('folder'),
                      tags,
                    })) as { retained?: number };
                    setFolder('');
                    setTag('');
                    setSearch('');
                    await refresh();
                    message(
                      moved.retained
                        ? '분류를 저장했습니다. 이전 위치에 사본 ' + moved.retained + '개가 남았습니다.'
                        : '음원 분류를 저장했습니다.',
                    );
                  });
                }}
              >
                <fieldset disabled={busy}>
                  <label>
                    보관 폴더
                    <select name="folder" defaultValue={active.folder}>
                      {library.folders.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    태그
                    <input name="tags" defaultValue={active.tags?.join(', ')} placeholder="대검, 금속" />
                  </label>
                  <button>분류 저장</button>
                </fieldset>
                <p className="note">
                  폴더를 변경하면 이 음원의 모든 버전이 이동합니다. 이전 경로를 참조한 도구는 경로를 다시
                  조회하세요.
                </p>
              </form>
            </details>
            <Versions
              key={active.asset_id + ':' + revision}
              {...props}
              asset={active.asset_id}
              name={active.name}
            />
          </div>
        )}
        {!active && (
          <div className="list">
            {filtered.slice(0, show).map((a) => (
              <button className="entry" key={a.asset_id} onClick={() => select(a.asset_id)}>
                <Icon n={1} />
                <span>
                  <strong>{a.name}</strong>
                  <small>
                    {a.folder} · {a.asset_id}
                  </small>
                </span>
                <span className="tags">{a.tags?.map((t) => '#' + t).join(' ')}</span>
                <span className="pill">{labels[a.kind] || a.kind}</span>
              </button>
            ))}
            {!filtered.length && (
              <p>
                {assets.length
                  ? '검색 조건에 맞는 음원이 없습니다.'
                  : '새 음원을 제작하거나 원본을 가져오세요.'}
              </p>
            )}
            {show < filtered.length && <button onClick={() => setShow(show + 30)}>더 보기</button>}
          </div>
        )}
      </section>
    </>
  );
}

function Reviews({ project, run, busy, message }: Shared) {
  const [reviews, setReviews] = useState<Item[]>([]);
  const [review, setReview] = useState<Review>();
  const [details, setDetails] = useState('');
  async function load() {
    setReviews(await rows('review.list', { project_id: project }));
  }
  useEffect(() => {
    void load().catch((e) => message(describe(e)));
  }, [project]);
  const c = review?.snapshot.candidate;
  return (
    <section aria-label="검토 대기">
      <div className="between">
        <h2>제출된 후보</h2>
        <button disabled={busy} onClick={() => run(load)}>
          <Icon n={10} />
          새로고침
        </button>
      </div>
      <p className="note">
        검토 기록과 라이브러리의 대표 선택은 따로 관리합니다. 게임 적용은 사용자가 결정합니다.
      </p>
      {!reviews.length && <p>아직 제출된 검토 기록이 없습니다.</p>}
      {reviews.map((row) => (
        <button
          className="entry"
          key={String(row.review_id)}
          onClick={() =>
            run(async () => {
              const record = await query<Review>('review.get', {
                project_id: project,
                review_id: row.review_id,
              });
              setReview(record);
              setDetails(JSON.stringify(record, null, 2));
            })
          }
        >
          {row.asset_id} · {row.version_id}
          <small>{row.review_id}</small>
          <span className="pill">{labels[String(row.state)] || row.state}</span>
        </button>
      ))}
      {review && c && (
        <div>
          <h3>{review.review_id}</h3>
          <p>{review.snapshot.summary}</p>
          <small>후보 SHA-256 · {c.sha256}</small>
          <div className="line">
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await query<{ matches: boolean }>('review.check', {
                    project_id: project,
                    review_id: review.review_id,
                  });
                  setDetails(JSON.stringify(result, null, 2));
                  message(
                    result.matches
                      ? '현재 파일과 연결 자료가 검토 기록과 일치합니다.'
                      : '제출 이후 자료가 달라졌거나 확인할 수 없습니다.',
                  );
                })
              }
            >
              현재 자료 일치 확인
            </button>
            <ListenButton track={{ asset: c.asset_id, version: c.version_id, expectedSha256: c.sha256 }}>
              검토 후보 재생
            </ListenButton>
          </div>
          <details>
            <summary>상세 응답</summary>
            <pre>{details}</pre>
          </details>
        </div>
      )}
    </section>
  );
}
function Settings({ busy, run, message: setMessage }: Shared) {
  const [details, setDetails] = useState('');

  const [account, setAccount] = useState('');
  const [key, setKey] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [calls, setCalls] = useState('');
  const [credits, setCredits] = useState('');
  return (
    <>
      <Connections busy={busy} run={run} message={setMessage} />
      <section aria-label="ElevenLabs 연결">
        <h2>ElevenLabs 연결</h2>
        <label>
          계정 ID{' '}
          <input
            disabled={busy}
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          API Key{' '}
          <input
            disabled={busy}
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          생성 요청 총한도{' '}
          <input
            disabled={busy}
            type="number"
            min="0"
            max="1000000"
            value={calls}
            onChange={(e) => setCalls(e.target.value)}
          />
        </label>
        <label>
          예약 크레딧 총한도{' '}
          <input
            disabled={busy}
            type="number"
            min="0"
            max="1000000000"
            value={credits}
            onChange={(e) => setCredits(e.target.value)}
          />
        </label>
        <label>
          <input
            disabled={busy}
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />{' '}
          유료 생성 허용
        </label>
        <p>
          한도는 이 PC의 동일 workspace 누적 기록에 적용되며 자동 초기화되지 않습니다. 실제 청구액 상한은
          보장하지 않습니다. 서비스 측 Key 한도도 설정하세요.
        </p>
        <button
          disabled={busy || !account || !key || (enabled && (!calls || !credits))}
          onClick={() =>
            run(async () => {
              try {
                const reply = await invoke<Reply>('save_connection', {
                  accountId: account,
                  key,
                  enabled,
                  requestLimit: Number(calls || 0),
                  creditLimit: Number(credits || 0),
                });
                if (!reply.ok) throw new Error(reply.error?.code ?? '저장 실패');
                setMessage('Windows Credential Manager에 저장했습니다. 제작 화면에서 작업을 요청하세요.');
              } finally {
                setKey('');
              }
            })
          }
        >
          연결 설정 저장
        </button>
        <button
          disabled={busy || !account}
          onClick={() =>
            run(async () => {
              setKey('');
              const reply = await invoke<Reply>('disconnect_connection', { accountId: account });
              if (!reply.ok) throw new Error(reply.error?.code ?? '해제 실패');
              setMessage('저장된 Key와 생성 허용 설정을 삭제했습니다.');
            })
          }
        >
          연결 해제
        </button>
      </section>
      <details>
        <summary>엔진 상태</summary>
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const reply = await invoke<Reply>('sound_status');
              setDetails(JSON.stringify(reply, null, 2));
              setMessage(reply.ok ? '엔진에 연결했습니다.' : (reply.error?.code ?? '연결 실패'));
            })
          }
        >
          엔진 상태
        </button>
        <pre>{details}</pre>
      </details>
    </>
  );
}

function Banner({ title, body, children }: React.PropsWithChildren<{ title: string; body: string }>) {
  return (
    <section className="banner">
      <svg viewBox="0 0 420 220" preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: 96 }, (_, i) => {
          const x = i * 4.5,
            h =
              6 +
              (60 + 31 * Math.cos(i * 0.12)) *
                Math.pow(Math.sin(i * 0.09), 2) *
                (0.35 + 0.65 * Math.abs(Math.sin(i * i * 0.64)));
          return (
            <path
              key={i}
              d={'M' + x + ' ' + (110 - h) + 'v' + 2 * h}
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="2.2"
            />
          );
        })}
      </svg>
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="line">{children}</div>
      </div>
    </section>
  );
}

function App() {
  const [screen, setScreen] = useState<Screen>('프로젝트 홈');
  const [project, setProject] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [library, setLibrary] = useState<Library>();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [revision, bump] = useState(0);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [asset, setAsset] = useState('');
  const [batch, setBatch] = useState('');
  const [modal, popup] = useState<'create' | 'projects' | 'import'>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [backup, setBackup] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  const locked = useRef(false);
  const epoch = useRef(0);
  const current = projects.find((p) => p.project_id === project);
  const ready = !!library && !library.legacy;
  const message = React.useCallback((s: string) => setNotice(s), []);
  const shared = { busy, run, message, project };
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    message('');
    try {
      await action();
    } catch (e) {
      message(describe(e));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function navigate(to: Screen) {
    setScreen(to);
    setNotice('');
    setBatch('');
    setAsset('');
    main.current?.scrollTo(0, 0);
  }
  async function openProject(id: string) {
    const info = await query<Library>('library.status', { project_id: id });
    epoch.current++;
    setLibrary(info);
    setProject(id);
    setBackup('');
    setIssues([]);
    setBatches([]);
    localStorage.setItem('lastProject', id);
    popup(undefined);
    navigate('프로젝트 홈');
  }
  async function refresh() {
    const token = ++epoch.current;
    const info = await query<Library>('library.status', { project_id: project });
    if (token !== epoch.current) return;
    setLibrary(info);
    if (info.legacy) return;
    const problems = await rows<Issue>('library.scan', { project_id: project });
    if (token !== epoch.current) return;
    setIssues(problems);
    bump((n) => n + 1);
  }
  useEffect(() => {
    void run(async () => {
      const all = await rows<Project>('project.list');
      setProjects(all);
      const last = localStorage.getItem('lastProject');
      if (last && all.some((p) => p.project_id === last)) {
        try {
          await openProject(last);
        } catch (e) {
          message('마지막 프로젝트를 열 수 없습니다. 다른 프로젝트를 선택하세요. ' + describe(e));
        }
      }
    });
  }, []);
  useEffect(() => {
    if (!project || !ready) return;
    const check = () => {
      if (!locked.current) void refresh().catch((e) => message(describe(e)));
    };
    window.addEventListener('focus', check);
    void refresh().catch((e) => message(describe(e)));
    return () => window.removeEventListener('focus', check);
  }, [project, ready]);
  useEffect(() => {
    if (!ready || !['프로젝트 홈', '작업 현황'].includes(screen)) return;
    let active = true;
    let timer = 0;
    async function update() {
      try {
        const data = await rows<Batch>('studio.list', { project_id: project });
        if (active) {
          setBatches(data.sort((a, b) => b.order - a.order));
          if (screen === '프로젝트 홈') {
            const info = await query<Library>('library.status', { project_id: project });
            if (active) setLibrary(info);
          }
        }
      } catch (e) {
        if (active) message(describe(e));
      }
      if (active) timer = window.setTimeout(update, 8000);
    }
    void update();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [project, ready, screen, revision]);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  const make = (
    <button className="primary" disabled={busy} onClick={() => navigate('음원 제작')}>
      <Icon n={7} />
      음원 제작
    </button>
  );
  const bring = (
    <button
      disabled={busy}
      onClick={() => {
        message('');
        popup('import');
      }}
    >
      <Icon n={8} />
      원본 가져오기
    </button>
  );
  const create = (
    <button
      className="primary"
      disabled={busy}
      onClick={() => {
        message('');
        popup('create');
      }}
    >
      <Icon n={7} />새 프로젝트
    </button>
  );
  const chooser = (
    <div className="list">
      {projects.map((p) => (
        <button
          className="entry"
          disabled={busy}
          key={p.project_id}
          onClick={() => run(() => openProject(p.project_id))}
        >
          <Icon n={2} />
          <span>
            <strong>{p.name}</strong>
            <small>{p.project_id}</small>
          </span>
          <small>{project === p.project_id ? '현재 프로젝트' : '열기　→'}</small>
        </button>
      ))}
    </div>
  );
  const home = screen === '프로젝트 홈';
  const draft = project && localStorage.getItem('studio.draft.' + project);
  const state = (
    <div className="notice" role="status" aria-live="polite">
      {notice || '처리 중…'}
      {!busy && (
        <button aria-label="알림 닫기" onClick={() => message('')}>
          ×
        </button>
      )}
    </div>
  );
  const openAsset = (id: string) => {
    navigate('라이브러리');
    setAsset(id);
  };
  return (
    <ListenProvider key={project} project={project} message={message}>
      <div className="shell">
        <aside className="rail">
          <div className="brand" aria-label="DK AI GameSound GenManager">
            <Icon n={6} />
            <div>
              DK AI <b>GameSound</b>
              <small>GenManager</small>
            </div>
          </div>
          <button
            className="project"
            onClick={() => {
              message('');
              popup('projects');
            }}
            disabled={busy}
          >
            <Icon n={2} />
            <span>{current?.name || '프로젝트'}</span>
            <Icon n={9} />
          </button>
          <nav aria-label="작업 화면">
            {screens.map((s, i) => (
              <button
                key={s}
                aria-current={screen === s ? 'page' : undefined}
                disabled={busy || (!ready && i > 0 && i < 5)}
                onClick={() => navigate(s)}
              >
                <Icon n={i} />
                {s}
                {i === 2 && issues.length > 0 && <b>{issues.length}</b>}
              </button>
            ))}
          </nav>
          <small className="release">v0.12.0</small>
        </aside>
        <main ref={main}>
          <header>
            <h1>{screen}</h1>
            <div className="line">
              {ready && screen === '라이브러리' && (
                <>
                  {bring}
                  {make}
                </>
              )}
              {ready && screen === '작업 현황' && make}
              {ready && home && (
                <button disabled={busy} onClick={() => run(refresh)}>
                  <Icon n={10} />
                  새로고침
                </button>
              )}
            </div>
          </header>
          {!modal && (notice || busy) && state}
          {home && !project && (
            <>
              <Banner
                title="첫 사운드를 만들어 보세요"
                body="프로젝트를 만들면 API 키 없이 효과음과 짧은 음악을 만들 수 있습니다."
              >
                {create}
                {!!projects.length && <button onClick={() => popup('projects')}>기존 프로젝트 열기</button>}
              </Banner>
              {projects.length ? (
                <section>
                  <h2>내 프로젝트</h2>
                  {chooser}
                </section>
              ) : (
                <div className="steps">
                  {['프로젝트 만들기', '음원 제작하기', '듣고 선택하기'].map((title, i) => (
                    <section key={title}>
                      <Icon n={[2, 1, 4][i]} />
                      <h3>{title}</h3>
                      <p>
                        {
                          [
                            '이름을 정하고 음원을 보관할 폴더를 선택하세요.',
                            '원하는 소리를 설명하거나 직접 설정해 여러 후보를 만드세요.',
                            '후보를 번갈아 듣고 게임에 쓸 대표 버전을 고르세요.',
                          ][i]
                        }
                      </p>
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
          {home && library?.legacy && (
            <section className="alert">
              <h2>기존 프로젝트 전환</h2>
              <p>
                {current?.name}의 음원 {library.count}개를 새 폴더 구조로 옮깁니다. 외부 도구에서는 변경된
                경로를 다시 조회해야 합니다.
              </p>
              <p>
                확인 후 프로젝트 DB와 카탈로그, 등록 음원을 백업합니다. 구버전을 다시 사용하려면 이 백업을
                복원하세요.
              </p>
              <p className="note">{library.root}</p>
              <div className="line">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const result = (await request('library.migrate', { project_id: project })) as {
                        backup: string;
                        retained: number;
                      };
                      setBackup(result.backup);
                      await refresh();
                      message(
                        '전환을 마쳤습니다.' +
                          (result.retained
                            ? ' 이전 위치에 남은 사본 ' + result.retained + '개를 확인하세요.'
                            : ''),
                      );
                    })
                  }
                >
                  백업 후 전환
                </button>
                <button disabled={busy} onClick={() => popup('projects')}>
                  다른 프로젝트 선택
                </button>
              </div>
            </section>
          )}
          {ready && home && (
            <>
              <Banner
                title={current?.name || project}
                body={'음원 ' + library!.count + '개　·　폴더 ' + library!.folders.length + '개'}
              >
                {make}
                {bring}
              </Banner>
              {backup && <section>전환 전 백업 위치 · {backup}</section>}
              {issues.length > 0 && (
                <button className="entry warn" onClick={() => navigate('라이브러리')}>
                  파일 {issues.length}개의 위치를 확인하세요 <strong>복구하기 →</strong>
                </button>
              )}
              {draft && (
                <button className="entry" onClick={() => navigate('음원 제작')}>
                  <Icon n={1} />
                  작성 중인 제작 설정 <strong>이어서 작업하기 →</strong>
                </button>
              )}
            </>
          )}
          {ready && (home || screen === '작업 현황') && (
            <section className="jobs">
              <div className="between">
                <h2>{home ? '최근 제작 작업' : '전체 제작 작업'}</h2>
                {home && (
                  <button className="quiet" onClick={() => navigate('작업 현황')}>
                    전체 보기 →
                  </button>
                )}
              </div>
              {!batches.length && (
                <p className="note">직접 요청하거나 AI가 시작한 제작 작업이 여기에 표시됩니다.</p>
              )}
              {(home ? batches.slice(0, 5) : batches).map((row) => (
                <button
                  disabled={busy}
                  key={row.batch_id}
                  className="entry"
                  onClick={() => {
                    navigate('음원 제작');
                    setBatch(row.batch_id);
                  }}
                >
                  <Icon n={1} />
                  <span>
                    <strong>{row.name || row.asset_id || row.batch_id}</strong>
                    <small>
                      {labels[row.type] || row.type} · {row.count}건{!home ? ' · ' + row.batch_id : ''}
                    </small>
                  </span>
                  <span className={'pill ' + row.state}>{labels[row.state] || row.state}</span>
                  <span>{row.state === 'completed' ? '결과 보기' : '작업 확인'} →</span>
                </button>
              ))}
            </section>
          )}
          {ready && screen === '음원 제작' && (
            <Studio
              key={project}
              {...shared}
              open={openAsset}
              resume={batch}
              compare={(id, name) => <Versions {...shared} key={id} asset={id} name={name} />}
            />
          )}
          {ready && screen === '라이브러리' && (
            <LibraryView
              {...shared}
              initial={asset}
              issues={issues}
              refresh={refresh}
              library={library!}
              revision={revision}
            />
          )}
          {ready && screen === '검토 기록' && <Reviews {...shared} />}
          {screen === '연결 설정' && <Settings {...shared} />}
          <dialog
            ref={dialog}
            onCancel={(e) => {
              if (busy) e.preventDefault();
              else popup(undefined);
            }}
          >
            <button className="close" aria-label="닫기" disabled={busy} onClick={() => popup(undefined)}>
              ×
            </button>
            {modal === 'projects' && (
              <>
                <h2>프로젝트 선택</h2>
                {chooser}
                {create}
              </>
            )}
            {modal === 'create' && (
              <SuggestForm
                busy={busy}
                run={run}
                done={async (id) => {
                  setProjects(await rows('project.list'));
                  await openProject(id);
                }}
              />
            )}
            {modal === 'import' && (
              <SuggestForm
                busy={busy}
                run={run}
                project={project}
                done={async (id) => {
                  popup(undefined);
                  openAsset(id);
                  await refresh();
                  message('원본을 등록했습니다.');
                }}
              />
            )}
            {modal && (notice || busy) && state}
          </dialog>
        </main>
        <footer>
          <Player />
        </footer>
      </div>
    </ListenProvider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
