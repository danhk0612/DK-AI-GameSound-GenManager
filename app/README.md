# DK AI GameSound GenManager v0.12.0 개발본

Windows에서 게임 음원을 제작하고 후보를 관리한다. [시작 안내](START_HERE.md)와 [전체 사용 예시](../README.md)를 참고한다. GUI와 외부 AI는 같은 프로젝트, 작업 큐와 대표 버전을 사용한다. 게임 리소스 배치와 코드 연결은 사용자 또는 연결된 AI가 맡는다.

새 저장 계약은 [제작 스튜디오](../docs/STUDIO_012.md)와 [아키텍처](../ARCHITECTURE.md)를 우선한다. 기존 T01 경로 설명은 전환 이전에 해당한다.

## 제작과 채택

- 내장 합성은 API 키 없이 WAV를 만든다. ChatGPT로 로그인한 Codex CLI가 있으면 자연어로 합성 설정을 요청할 수 있다. 외부 제작물은 `asset.candidate`로 등록한다.
- `studio.submit`에 프로젝트와 묶음 ID, 1~10개 작업을 전달한다. `studio.get`과 `studio.list`로 진행 상황을 조회한다. 재시작 후 중단된 유료 작업은 자동 재전송하지 않는다.
- `asset.selected.set`으로 대표 버전을 지정하고 `asset.selected.get`으로 검증된 경로와 해시를 조회한다. GPT 비교 평가를 요청하면 추천 후보를 대표로 지정한다. 사용자는 언제든 바꿀 수 있다.
- OpenAI API와 ElevenLabs의 키는 Windows 자격 증명 관리자에 분리 저장한다. 유료 제작·평가 전 Windows 승인 창이 열린다. 키와 요청·크레딧 한도만으로는 유료 작업이 실행되지 않는다. [제작 계약과 제약](../ARCHITECTURE.md)을 참고한다.

[전체 명령·입력·저장·중단 복구 계약](../docs/T01_LOCAL_LIBRARY.md)을 따른다. 다운로드한 개발 ZIP에는 같은 내용을 `LOCAL_LIBRARY.md`로 동봉한다. T02 계약은 `GENERATION.md`, T03 계약은 `AUDIO.md`, T04 비동기 계약은 `ASYNC_AUDIO.md`로 동봉한다. 검토/이력 계약은 `REVIEW.md`다.

## 빠른 시작

`dk-sound-engine.exe`, `dk-sound-cli.exe`, `dk-sound-mcp.exe`, 선택적 `dk-sound-gui.exe`를 같은 폴더에 둔다. Windows 11 x64를 우선 개발 대상으로 한다. CLI/MCP는 WebView2 없이 동작하고 GUI에는 별도 WebView2 Runtime이 필요하다. SQLite는 기본 빌드에 정적으로 포함한다. 로컬 관리/mock에는 FFmpeg/API Key가 필요하지 않다.

```powershell
.\dk-sound-cli.exe schema
.\dk-sound-cli.exe version
.\dk-sound-cli.exe status
'{"protocol_version":1,"op":"project.list"}' | .\dk-sound-cli.exe request
```

실제 파일을 등록하기 전에 기존 로컬 작업공간 폴더를 정하고 project.create로 프로젝트를 만든다. [호출 예시와 필드](../docs/T01_LOCAL_LIBRARY.md)를 사용한다. 데이터는 LOCALAPPDATA 인덱스와 선택한 작업공간의 프로젝트별 DB/원본/후보 폴더에 저장한다. 실행 파일 폴더에 사용자 자료를 두지 않는다.

CLI stdout은 JSON 한 개이며 성공 exit 0/오류 exit 1이다. schema는 엔진 없이 공통 MCP 도구 스키마를 출력한다. --help만 일반 텍스트다. 모든 프로젝트 자료 호출에 project_id를 넣고 안정된 lowercase ID를 사용한다. 파일 import는 읽기·복사이며 외부 원본 이동/수정이나 기존 ready 버전 덮어쓰기를 하지 않는다.

오류/응답 유실 후 새 ID로 무조건 반복하지 않는다. asset.versions/file과 project.recover로 상태를 대조하고 같은 입력/같은 ID로 재개한다. 기존 이전 버전 엔진이 실행 중이면 이전 CLI의 shutdown 또는 5분 idle 종료 후 새 실행 파일 세트를 사용한다. 버전/경로가 다른 바이너리를 한 폴더에 섞지 않는다.

## Linux headless 자동화

이 버전의 Linux 환경에서는 Windows 승인 창을 사용할 수 없어 실제 유료 생성은 차단된다. 로컬 제작과 관리, 모의 작업을 사용할 수 있다.

[Linux 실행 계약](../docs/T04_LINUX_HEADLESS.md)에 따라 `DK_SOUND_ROOT`를 현재 UID의 private 0700 절대 경로로 명시하면 같은 native CLI/MCP/단일·다건 recipe를 사용할 수 있다. local Unix socket/lock과 공통 엔진으로 파일 관리·FFmpeg 편집/분석·후보 검토를 실행한다. [Linux 인증 세션/HTTPS](../docs/T02_LINUX_PROVIDER.md)를 구현했다. `automation/linux_session.py`는 숨김 입력 또는 private key FD로 foreground 엔진 세션을 시작하며 키를 저장하지 않는다. 실제 Key/과금 검증과 Linux GUI는 미확인/미지원이다. mock 합성은 실제 제작 음원이 아니다. Windows 경로/보안/인증은 유지한다.

## 편집·분석 자동화

[FFmpeg 경로 설정·전체 입력·출력/검사 조건·중단/복구](../docs/T03_AUDIO.md)를 따른다. 신뢰하는 ffmpeg.exe/ffprobe.exe 경로를 audio.tools.set으로 명시한다. 원본을 보존하며 새 후보만 만든다. 출력 형식·rate/channel·trim/gain/fade와 검사 임계값은 필수 입력이고 생략 시 자동 기본값을 적용하지 않는다.

긴 작업은 [audio.submit(action=edit/analyze) → audio.get/list → audio.cancel](../docs/T04_ASYNC_AUDIO.md)을 사용한다. 큐 등록은 즉시 반환하며 처리 중 새 제출·조회·취소가 가능하다. 기존 audio.analyze/edit는 동기 호환 명령으로 유지한다. cancel_requested는 요청 접수이며 최종 cancelled를 확인한다. output_ready 이후에는 취소 대신 기존 등록/복구를 진행한다. 새 ID로 자동 반복하지 않는다. 외부 도구 통합 7개는 도구 경로가 필요한 ignore 테스트이므로 T04 문서의 --include-ignored 명령을 사용한다.

## 검토 제출·후보 이력

[전체 계약과 호출 예시](../docs/T04_REVIEW.md)에 따라 review.submit/get/list/withdraw/check와 asset.history를 사용한다. 후보 SHA-256과 선택한 검사 근거를 고정하며 현재 자료 변경을 감지한다. pending/withdrawn만 제공하고 검토 제출은 승인이 아니다. GUI에서 목록/상세·검토 후보 재생·현재 일치 확인·버전 이력을 조회할 수 있다.

## JSON 작업 정의 자동화

[선택형 Python 클라이언트와 예제](../docs/T04_AUTOMATION.md)는 원본 등록→후보 import/편집→선택 검사→검토 제출을 CLI 또는 MCP로 연결한다. Python 3.11+ 표준 라이브러리만 사용하며 핵심 프로그램에는 Python이 필요 없다. `dk-sound-cli validate`로 모든 공통 요청의 문법을 엔진 없이 검사한 후 실행한다. `--validate-only`는 등록 없이 이 검사만 수행한다. 중단 시 작업 ID를 대조하고, 실패/취소/중단 작업을 새 ID로 자동 반복하지 않는다. 개발 ZIP에는 `AUTOMATION.md`와 `automation/`을 동봉한다.

## 여러 사운드 자동화

[batch 사용법](../docs/T04_BATCH.md)의 `automation/sound_batch.py`와 `local-batch.json`으로 최대 32개 작업을 묶는다. 전체 입력/ID 충돌을 먼저 검사하고 순차 실행하며 항목별 JSON/JSONL 결과를 반환한다. `--only`로 항목을 선택해 기존 ID로 대조할 수 있다. `--keep-going`도 결과 불확실 오류에서는 중단한다. UI/게임 적용을 추가하지 않는다. 개발 ZIP에는 `BATCH.md`를 포함한다.

## MCP stdio 설정

해당 로컬 프로그램을 실행할 수 있는 MCP 클라이언트에서 설정한다. 웹 ChatGPT 직접 연결을 보장하지 않는다.

```json
{
  "mcpServers": {
    "dk-gamesound": {
      "command": "C:\\Tools\\DKGameSound\\dk-sound-mcp.exe",
      "args": []
    }
  }
}
```

newline JSON-RPC stdio, protocolVersion 2025-06-18 또는 2025-11-25. initialize → notifications/initialized → tools/list/call 순서다. 52개 도구의 inputSchema를 읽고 arguments를 제출한다. 이름은 sound_project_create, sound_asset_import처럼 op의 마침표를 밑줄로 바꾼 형태다. protocol_version/op를 arguments에 넣지 않는다. content text/structuredContent는 같은 공통 결과이며 실패는 isError=true다. shutdown은 CLI만 제공한다. 원격 계정·Voice·모델 조회와 후보 생성 도구를 포함한다. 편집·분석 도구도 같은 schema를 사용한다. 승인/게임 적용 도구는 없다.

## 엔진과 GUI

SID별 Global mutex와 owner-only protected DACL의 local named pipe를 사용한다. remote-client rejection과 first-instance 보호를 설정한다. 같은 사용자의 프로젝트/현재 폴더/Windows 세션이 달라도 한 엔진에 연결한다. 같은 SID의 악성 프로세스/관리자를 차단하는 보안 제품은 아니다.

최초 요청에서 자동 기동하며 child stdio를 분리한다. 엔진 연결은 최대 10초, 응답은 최대 300초 대기하고 전송 후 자동 재제출하지 않는다. 단일 writer 스레드가 로컬 작업을 순차 처리하며 상태에 queued/running을 표시한다. GUI/클라이언트를 닫아도 복사·큐에 등록된 생성은 계속된다. 긴 작업 중 status/job.get/list와 audio.submit/get/list/cancel 및 review.get/list/asset.history를 별도 처리한다. 정상 shutdown은 busy에서 거절하고 force 옵션은 없다. 연결/queued/running이 모두 0인 상태가 5분 지속되면 idle 종료한다. 요청마다 pipe를 연결하므로 창이나 MCP가 열려 있다는 이유만으로 엔진을 상시 유지하지 않는다.

GUI는 프로젝트 목록/명시적 선택, 파일 검색/종류·버전 목록, 해시 대조 후 재생을 제공한다. GUI에서 프로젝트 생성·원본 등록·작업 취소와 계정 연결·한도 설정을 수행한다. 미리듣기 최대 16 MiB, WebView2 지원 코덱에 한정하며 보관 허용 크기 512 MiB와 구분한다. 저장된 검사 ID로 파형·수치를 조회하고 비교용 재생기를 보관하고 작업 ID의 상태/단계 조회와 취소 요청을 할 수 있다. 주관 청감/품질 적합 판정은 별도다.

## 빌드

Windows Rust/MSVC build tools, Node 24, GUI용 WebView2를 준비한 뒤 app/에서 실행한다.

```powershell
npm ci
npm run build
cargo build --locked --release --bins
cargo build --locked --release --features gui,custom-protocol --bin dk-sound-gui
```

[빌드 workflow](../.github/workflows/t00-b-build.yml)는 정확한 SHA의 실행 파일·명령 문서·manifest를 개발 artifact로 묶는다. 사용자 지시에 따라 Windows 화면/청감·장시간 실기를 기다리지 않고 구현을 진행한다. artifact는 정식 Release/공개 배포 승인이 아니다. 일반 로컬 회귀는 `cargo test --locked --lib`로 실행할 수 있다.

공식 구현 근거: [rusqlite](https://docs.rs/rusqlite/0.37.0/rusqlite/), [SQLite user_version](https://www.sqlite.org/pragma.html#pragma_user_version), [RustCrypto SHA-2](https://docs.rs/sha2/0.10.9/sha2/), [Tokio named pipe](https://docs.rs/tokio/latest/tokio/net/windows/named_pipe/struct.ServerOptions.html), [Tauri Rust 호출](https://v2.tauri.app/develop/calling-rust/). 문서와 실제 실행 증거를 구분한다.

## Windows 편집 + NAS 파일 + Docker Codex 연결

사용자 요청에 따라 [NAS 파일 설정 안내](../docs/WINDOWS_NAS_SETUP.md)를 추가했다. 최상단 elevenlabs.local.json에 key/허용·한도를 적고 저장하면 Codex가 --config로 검사/기동한다. 실제 파일과 편집기 백업은 Git 제외하고, Git의 elevenlabs.config.example.json에는 빈 key·생성 false/한도 0만 둔다. stdin/숨김 입력/private FD도 유지하며 실제 키 파일을 출력하거나 덮어쓰지 않는다.

## 라이선스

DK AI GameSound GenManager의 자체 코드와 문서에는 MIT 라이선스가 적용됩니다. 전문은 저장소와 배포 ZIP의 `LICENSE`에 있습니다. 외부 구성 요소의 고지는 ZIP의 `THIRD-PARTY-NOTICES.txt`에서, 게임 음원과 ElevenLabs 생성물의 사용 조건은 각 출처에서 확인하세요.
