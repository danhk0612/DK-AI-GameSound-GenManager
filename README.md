# DK AI GameSound GenManager

게임 효과음, 환경음, BGM, 캐릭터 대사를 만들고 프로젝트별로 비교·관리하는 Windows 프로그램입니다. GUI에서 선택한 대표 버전을 Codex나 다른 AI가 CLI·MCP로 바로 조회할 수 있습니다.

**[Windows x64 포터블 ZIP 다운로드](https://github.com/danhk0612/DK-AI-GameSound-GenManager/releases/download/v0.12.0/DK-AI-GameSound-GenManager-v0.12.0-windows-x64.zip)** · [v0.12.0 릴리스와 SHA-256](https://github.com/danhk0612/DK-AI-GameSound-GenManager/releases/tag/v0.12.0)

## v0.12.0에서 첫 효과음 만들기

**기존 사용자**는 이전 엔진을 종료하고 프로젝트와 카탈로그를 별도 백업한 뒤 새 폴더에 압축을 푸세요. [저장 구조 전환 및 구버전 복원 안내](docs/T01_LOCAL_LIBRARY.md)를 먼저 확인하세요.

1. Windows에서 같은 버전의 네 실행 파일을 한 폴더에 두고 **dk-sound-gui.exe**를 실행합니다. GUI에는 WebView2 Runtime이 필요합니다.
2. **프로젝트 홈 → 새 프로젝트**에서 이름과 작업공간 폴더를 지정합니다. 프로젝트 ID는 자동으로 제안됩니다.
3. **음원 제작 → 내장 합성**에서 음원 이름을 입력하고 타격, 길이 800ms, 후보 수 3을 지정합니다. 설명을 비우고 **제작 요청**을 누르면 외부 연결 없이 합성합니다. 설명을 적으면 Codex가 고정값을 유지하며 나머지 설정을 설계합니다.
4. 후보를 바로 듣고 두 후보에 A와 B를 지정해 비교합니다. **대표 지정**으로 선택한 버전은 AI도 같은 ID로 조회할 수 있습니다.

## 제작 방식과 준비물

| 작업 | 필요한 연결 | 결과 |
| --- | --- | --- |
| 내장 합성 | 없음 | 클릭·타격·마법·바람·짧은 BGM 루프 WAV |
| Codex 설계 + 내장 합성 | PATH에 설치한 Codex CLI와 ChatGPT 로그인 | 자연어 요청을 합성 설정으로 변환해 로컬에서 제작 |
| 외부 후보 등록 | 로컬 음원 파일 | 원본 파일을 보존하고 작업공간으로 복사 |
| OpenAI 음성 | OpenAI API 키 | 한국어 캐릭터 대사 WAV |
| GPT 비교 평가 | OpenAI API 키 | WAV·MP3 후보 2~8개를 비교해 선택 사유와 대표 버전 기록 |
| ElevenLabs | ElevenLabs API 키, 생성 허용, 요청·크레딧 한도 | 효과음·음악·대사 후보 |
| 편집·기술 분석 | FFmpeg·ffprobe 실행 경로 | 구간 편집, 게인 조정, 파형·음량 검사 |

**연결 설정**에서 Codex 로그인과 키 저장 여부를 확인합니다. API 키는 Windows 자격 증명 관리자에 분리해 저장합니다. ChatGPT 구독 사용량과 API 요금은 별개입니다.

**유료 작업은 묶음별로 승인합니다.** Windows 승인 창에서 작업 대상과 예상 예산을 확인하세요. GPT 비교 평가를 요청하면 선택한 후보 음원과 평가 기준이 OpenAI로 전송됩니다. 승인하지 않으면 유료 요청을 보내지 않습니다. 예상 예산과 예약 크레딧은 실제 청구액과 다를 수 있습니다. Windows 승인 창을 사용할 수 없는 Linux 환경에서는 유료 생성이 차단됩니다.

## 음원 관리

- 라이브러리에서 실제 폴더와 태그를 관리합니다. 폴더 변경 후에는 이전 절대 경로 대신 자산 ID로 음원을 다시 조회하세요.
- 기존 프로젝트는 전환 안내에서 확인한 경우에만 백업 후 새 구조로 옮깁니다. 구버전으로 돌아가려면 전환 전 백업이 필요합니다.
- 탐색기에서 파일을 옮긴 경우 프로젝트 열기, 창 재활성화 또는 **다시 검사**로 변경을 찾습니다. 같은 프로젝트의 Sounds 아래에서 크기와 해시가 일치하는 파일만 연결할 수 있습니다.

- 원본 없이 만든 자산은 첫 파일부터 동등한 후보로 비교합니다. 원본이 있는 자산에 새 후보를 추가할 때는 부모 버전을 지정합니다.
- AI 평가 후 자동 지정된 대표 버전도 사용자가 바꿀 수 있습니다. 대표 선택과 검토 제출은 별도로 관리합니다.
- 사용자가 직접 또는 연결된 AI를 통해 재제작과 게임 적용을 진행합니다. 매니저는 게임 파일을 자동으로 수정하지 않습니다.
- 미리듣기는 WebView2가 재생할 수 있는 형식으로 파일당 16 MiB까지, GPT 비교 평가는 WAV·MP3 합계 24 MiB까지 지원합니다.

## Codex와 외부 AI 연결

### MCP 등록

아래 예시의 경로를 실제 압축 해제 경로로 바꿉니다.

```powershell
codex mcp add dk-gamesound -- "C:\Tools\DKGameSound\dk-sound-mcp.exe"
```

다른 stdio MCP 클라이언트에서는 `dk-sound-mcp.exe`의 절대 경로를 명령으로 지정하고 인자는 비워 둡니다. MCP 프로토콜 `2025-06-18`과 `2025-11-25`를 지원합니다. 먼저 `sound_project_list`로 프로젝트를 확인하세요.

### CLI로 대표 버전 조회

압축을 푼 폴더에서 PowerShell을 엽니다. 아래 예시는 위에서 만든 프로젝트와 자산을 사용합니다.

```powershell
.\dk-sound-cli.exe version
.\dk-sound-cli.exe schema
'{"protocol_version":1,"op":"asset.selected.get","project_id":"demo","asset_id":"sword-hit"}' | .\dk-sound-cli.exe request
```

| 작업 | CLI 명령 | MCP 도구 |
| --- | --- | --- |
| 묶음 제출 | `studio.submit` | `sound_studio_submit` |
| 목록·결과 조회 | `studio.list`, `studio.get` | `sound_studio_list`, `sound_studio_get` |
| 외부 후보 등록 | `asset.candidate` | `sound_asset_candidate` |
| 대표 선택·조회 | `asset.selected.set`, `asset.selected.get` | `sound_asset_selected_set`, `sound_asset_selected_get` |

`validate`는 오프라인으로 요청 형식을 검사하고 `request`는 요청을 실행합니다. 한 묶음에 1~10개 작업을 담을 수 있습니다. 응답이 끊기면 새 요청을 만들기 전에 같은 `batch_id`로 상태를 조회하세요. 59개 도구의 명세는 ZIP의 `tools.json`에 있습니다.

> AI 지시 예시 — 프로젝트 demo에서 검격 효과음 후보 3개를 내장 합성으로 만들어 줘. 작업 ID와 버전 ID를 알려주고, 내가 대표를 고르면 그 파일의 경로와 해시를 조회해 줘. 게임 파일은 그대로 둬.

## 업데이트와 호환성

이전 버전의 작업이 끝나면 창을 닫고 이전 폴더에서 `.\dk-sound-cli.exe shutdown`으로 엔진을 종료합니다. 기존 카탈로그와 프로젝트 작업공간을 함께 백업하고 새 ZIP을 별도 폴더에 풉니다. 기존 데이터 경로와 키 저장 위치를 유지합니다. 네 실행 파일은 같은 버전으로 함께 사용하세요.

`dk-sound-gui.exe`는 사용자 화면, `dk-sound-cli.exe`는 명령 실행, `dk-sound-mcp.exe`는 AI 연결을 담당합니다. `dk-sound-engine.exe`는 자동으로 시작됩니다. `automation/`은 Python 3.11 이상에서 사용하는 선택형 예제입니다.

## 검증 범위와 문서

Windows에서 내장 합성, 실제 Codex 설계, WebView2 재생·비교, CLI·MCP 대표 버전 조회, FFmpeg 처리와 시험 DB 복원을 확인했습니다. 이번 버전의 OpenAI 음성·평가 및 ElevenLabs 유료 호출은 모의 응답으로 검증했습니다. 실제 계정의 모델 접근 권한과 음질은 별도 확인이 필요합니다.

[시작 안내](app/START_HERE.md) · [상세 사용법과 빌드](app/README.md) · [통합 확인 목록](docs/STUDIO_CHECK.md) · [구현·검증 기록](CURRENT_STATE.md)

자체 코드와 문서에는 [MIT 라이선스](LICENSE)가 적용됩니다. 외부 구성 요소는 ZIP의 `THIRD-PARTY-NOTICES.txt`를, 사용자 음원과 서비스 생성물은 각각의 이용 조건을 확인하세요.
