# 아키텍처와 채택 경계

## v0.12.0 스튜디오와 폴더 계약

아래 v0.11 계약에서 변경된 사항을 우선 적용한다. 공통 명령 60개 중 shutdown을 제외한 59개가 MCP에 노출된다. 프로젝트 DB는 v2, 카탈로그는 v5다. [T01의 새 물리 경로와 복원](docs/T01_LOCAL_LIBRARY.md)을 따른다.

- GUI는 프로젝트별 제작 초안과 마지막 프로젝트 ID를 WebView2 로컬 저장소에 둔다. 초안에는 프롬프트와 대사가 포함될 수 있다. 키는 기존 Windows 자격 증명 관리자에만 둔다. 새 음원 버튼은 현재 초안을 비운다.
- Codex가 반환한 제작 설정에 고정값을 먼저 적용한 뒤 공통 명령 검증을 수행한다. synth에 intensity 1~100, decay 20~300, texture 0~100, seamless 불리언과 timbre(pluck, bell, bass, reed)를 선택적으로 지정한다. 루프는 길이에 맞춰 박 수를 반올림한다.
- studio.list의 페이지 기준은 기존 ID순이다. 홈은 모든 페이지의 order로 묶음을 정렬한다. 한 묶음의 표시 이름은 첫 항목 기준이며 실제 비교 대상은 studio.get 결과의 자산 ID로 구분한다. interrupted 상태의 retry_local은 완료 결과가 기록되지 않은 내장 합성 요청이다. 새 묶음에 기존 버전 ID로 다시 요청하며 완료한 결과와 전송 불명인 유료 작업을 자동 제출하지 않는다.
- Codex CLI 0.179.0과 현재 앱의 stdio MCP 경로에서는 이 엔진이 검증할 수 있는 묶음별 사람 승인 증빙을 받지 않는다. 유료 작업은 Windows 기본 거절 창에서 승인한다. Windows 창이 없는 경우 승인할 수 없다. 프로젝트 전환과 외부 재연결도 엔진에서 별도로 확인한다.
- 미리듣기 파일당 16 MiB를 유지한다. 선택한 음원의 파형은 Web Audio로 계산한다. 기술 분석과 편집은 기존 FFmpeg 큐를 사용한다.

## 제작 및 대표 버전 계약

기존 project.sqlite3 v1과 catalog.sqlite3 v5에 각각 asset_selection과 studio_batches·studio_eleven 테이블을 필요할 때 추가한다. 기존 버전 번호, 기존 원본·후보·검토 기록은 보존한다. 기존 앱과 엔진을 동시에 실행하지 않는다. MCP는 2025-06-18과 2025-11-25를 지원한다.

- asset.candidate는 외부 파일을 복사한다. 원본이 있는 자산은 준비된 부모를 지정해야 한다. asset.selected.get은 현재 버전과 경로·해시·선택 사유를 반환한다. 선택 전에는 version_id가 null이다. asset.selected.set은 준비된 버전의 해시를 확인한 뒤 대표를 변경한다.
- studio.submit은 project_id·batch_id·items를 받는다. 한 묶음은 1~10개다. 같은 ID와 동일 요청은 기존 결과를 돌려주고 내용이 달라지면 거절한다. studio.list로 목록을 보고 studio.get으로 결과를 확인한다. 재시작 시 미완료 작업은 interrupted로 남겨 자동 재전송하지 않는다.
- synth는 asset_id·version_id·name·preset·duration_ms를 받는다. 프리셋은 click, impact, magic, wind, loop이며 길이는 50~60000 ms다. 선택 설정은 hz·seed·bpm·notes다. 외부 AI가 만든 WAV도 asset.candidate로 등록한다.
- voice는 자산·버전·표시 이름과 text를 받는다. evaluate는 asset_id, versions 배열 2~8개와 text를 받는다. WAV/MP3 합계 24 MiB까지 전송한다. eleven의 job은 project_id, op, protocol_version을 뺀 기존 job.submit 인자다. ElevenLabs는 별도 작업 큐를 거치므로 평가 대상이 준비된 뒤 평가를 요청한다.
- 창에 표시하는 OpenAI 예산은 음성 건당 0.03달러, 평가 요청당 0.06달러에 후보당 0.01달러를 더한 계획용 추정치다. 사용량이 있으면 [요금표](https://developers.openai.com/api/docs/pricing) 기준의 토큰 추정액을 반영하고 다음 건이 남은 예산을 넘으면 다시 묻는다. 가격 변경·실시간 음성 길이·토큰 사용에 따라 실제 청구액은 달라지며 서비스 측 결제 상한을 보장하지 않는다. ElevenLabs는 예약 크레딧을 별도 관리한다.
- GUI의 Codex 설계는 별도 임시 디렉터리에서 ChatGPT 로그인과 읽기 전용 codex exec를 사용한다. 제작 설정 JSON만 검증해 합성한다. OpenAI 키는 Windows 자격 증명 관리자의 전용 항목에 저장한다. 유료 요청은 사용자 확인 창을 사용할 수 있는 Windows 환경을 대상으로 한다. 기존 Linux 무인 실행은 유료 승인 창을 표시하지 못하므로 실서비스 생성이 차단된다.

2026-11-21 확장: [Music v1/짧은 음성](docs/T02_MUSIC_SHORT_VOICES.md)은 기존 generation worker·job.submit/예산/후보·character/dialogue를 재사용한다. 오프라인 초기 제작 계획기는 제출/인증 없이 명령을 출력한다. 새 GUI/DB schema/엔진을 추가하지 않는다.

## 채택 상태

Windows GUI, CLI·MCP, 공통 작업 규칙, 로컬 파일, ElevenLabs 연동과 사람 승인 경계가 요구사항이다. **2026-11-20 사용자의 기술 선택 위임에 따라 D01~D06을 채택했다.** 구체 선택과 미검증은 [현재 결정](docs/T00_A_DECISIONS.md)의 위임 결정 절을 따른다. 후속 사용자 지시 “실기, 점검 무시하고 진행해”로 실기 대기를 해제하고 app/에 T00-B 최소 엔진·CLI·MCP·GUI 실행 기반을 구현했다. 사용자 Windows 화면/청감은 미확인으로 남긴다. `spikes/t00-a/`의 격리 실험은 [결과](docs/T00_A_RESULTS.md)와 [결정 자료](docs/T00_A_DECISIONS.md)를 따르며 채택 구조가 아니다.

## 기술 비교와 선택

| 후보 | 장점 | 비용·위험 | 판단 |
| --- | --- | --- | --- |
| Tauri 2 + React/TypeScript + Rust | GUI와 독립 CLI가 Rust 작업 계층을 재사용하기 좋고 웹 UI 개발 가능 | Rust·MSVC·WebView2, 오디오 재생/파형 연결, IPC·MCP 라이브러리 검증 필요 | 위임 채택. 사용자 실기/제품 검증은 별도 |
| Electron + React/TypeScript + Node | UI·CLI 언어 통일, 웹 생태계 사용 | 런타임 배포 크기, DB·오디오/자격증명 네이티브 의존성 및 패키징 검증 | 비교 대안 |
| .NET + Windows GUI | Windows 파일·인증정보·배포 환경과 통합하기 좋음 | UI 기술 선택, CLI·MCP 재사용과 오디오 처리 경험 검증 필요 | Tauri 실패/부적합 시 비교 |

격리 Windows 자동 실행 증거를 근거로 Tauri/Rust 후보를 선택했다. 사용자 데스크톱과 제품 배포 검증은 자동 실행과 별도다. 데이터는 SQLite, 편집·분석은 FFmpeg/ffprobe 외부 프로세스를 우선 검토한다. 생성용 모델은 서비스 요청 설정이며 제품 내부 AI 모델을 만들지 않는다.

## 권장 구성과 책임

개발 순서는 자동화 경로 우선이다. 각 기능은 공통 명령의 구조화 요청/응답·오류와 CLI·MCP 어댑터, GUI 없는 회귀를 함께 만든다. GUI는 그 명령을 사용하는 최소 상태/실패 확인·재생/비교·설정·사람 승인 창으로 둔다. T04는 누락 연결·실제 클라이언트 호환·전체 흐름 검증을 마무리한다. 장식·상세 대시보드·전문 편집 화면은 현재 우선순위에 포함하지 않는다.

| 구성 | 책임 | 하지 않는 일 |
| --- | --- | --- |
| GUI | 프로젝트·목록·검색·재생·파형·후보 비교·작업 상태·사람 확인 | JS에서 API Key 또는 DB 직접 소유 |
| CLI | 구조화 입력/JSON 출력, 작업 제출·상태 조회 | 별도 생성·검증·적용 규칙 구현 |
| MCP stdio 어댑터 | 도구 스키마와 공통 명령 연결, stdout에는 프로토콜만 출력 | 단순 도구 호출을 사람 승인으로 간주 |
| 공통 작업 계층 | 프로젝트 격리, 버전·큐·한도·승인 정책, 요청 검증 | 화면·클라이언트별 정책 분기 |
| 로컬 엔진 호스트 | 장시간 작업 실행, DB·파일 변경 소유, 클라이언트 연결 | 원격 협업 서버 역할 |
| ElevenLabs 연결 모듈 | 계정·Voice 조회, TTS·SFX 요청, 사용량·결과 기록 | 게임 경로에 직접 저장 |
| 오디오 처리 모듈 | ffprobe 분석, FFmpeg 변환·편집, 기술 검사 | 원본·승인 버전 덮어쓰기 |

작업 흐름은 GUI/CLI/MCP → 공통 명령 → 큐 → 서비스/오디오 처리 → 후보 저장 → 검토이며, 게임 적용은 별도 승인 계약을 통과한다.

## 프로세스·동시 접근 권고

후보 A는 GUI·CLI·MCP가 각각 공통 라이브러리와 DB를 여는 구조다. 프로세스 수는 적지만 작업 소유권·한도 예약·DB와 파일 변경을 모든 진입점에서 조정해야 한다.

후보 B는 사용자별 단일 로컬 엔진이 큐·DB·파일 쓰기를 소유하고 GUI·CLI·MCP가 연결하는 구조다. GUI를 닫아도 장시간 작업을 유지하기 쉽고 쓰기 규칙을 모으지만, 기동 경쟁·인증된 로컬 IPC·종료·재연결 검증 비용이 있다. **사용자 SID별 후보 B를 위임 채택했다.** 항상 실행되는 Windows 서비스는 요구하지 않는다.

제품 IPC는 Windows local named pipe와 현재 사용자 SID 접근 제한으로 채택한다. 별도 DACL 실험과 제품 IPC 통합/원격 차단 검증은 구분한다. 원격 HTTP 서버는 초기 요구가 아니다. 최초 GUI/CLI/MCP 요청에서 자동 기동하고 SID별 중복 기동을 막는다. GUI 종료는 작업 취소가 아니다. 정상 busy 종료는 거절하며 연결된 클라이언트·대기/실행 작업이 모두 없는 상태가 5분 지속되면 idle 종료한다. 이 5분은 위임 설계값이며 기존 fixture 수치와 다르다. 사용자 지시로 이전 실기 선행 게이트를 해제하고 T00-B에서 구현한다. GUI 종료와 작업 취소를 동일하게 취급하지 않는다.

SQLite WAL은 읽기/쓰기 동시성에 도움을 주지만 동시 writer는 하나다. WAL만으로 작업·파일의 안전성을 보장하지 않는다. 프로젝트 DB는 로컬 디스크를 우선 검증하며 네트워크 공유의 DB를 지원한다고 가정하지 않는다. DB 트랜잭션을 원격 생성이나 FFmpeg 실행 동안 유지하지 않는다.

## 저장·데이터 계약 권고

앱 설정·계정 참조·프로젝트 인덱스와 사용자 사운드 작업공간을 분리한다. 앱 설정·엔진 발견 루트는 `%LOCALAPPDATA%\DK-Elevenlabs-GameSound-Manager`, 작업공간은 사용자가 지정한 로컬 디렉터리다. 세부 스키마·프로젝트 하위 경로는 T01 계약에서 확정한다. 제안 논리 구조는 프로젝트별 메타데이터 DB와 originals/, candidates/, exports/, recovery/다. 실행 파일 폴더를 사용자 자료 저장소로 삼지 않는다.

| 개체 | 최소 관계·속성 |
| --- | --- |
| Project | 독립 ID, 표시 이름, 작업공간, 선택적 게임 대상 경로 |
| SoundRequirement / Asset | 필요한 사운드 키와 자산 연결, BGM/SFX/Voice 종류 |
| AssetVersion | 원본/후보, 파일 해시·경로·기술 정보, 부모 버전, 출처 |
| Character / Dialogue | 프로젝트 ID, 캐릭터, Voice 참조, 대사·언어·생성 설정 |
| VoiceReference | 계정 참조 + 원격 Voice ID, 목록 캐시. 프로젝트 연결과 원격 소유 구분 |
| Job / Attempt | 요청 스냅샷, 상태, 시도별 결과·불확실성, 후보 버전·진행률 |
| BudgetReservation | 계정과 작업의 한도 예약·사용·불확실 비용 |
| Validation / Review | 버전 해시, 검사 조건·결과와 주관 검토를 분리 |
| ApplyPlan / Approval / Application | 버전 해시·대상·사람 승인·기존 파일·복구 관계 |

자산·대사·작업은 프로젝트 ID를 포함해 조회/변경을 제한한다. 같은 Voice를 여러 프로젝트에서 참조할 수 있지만 음원·설정은 암묵적으로 공유하지 않는다. 스키마 버전과 마이그레이션은 T01 계약에서 확정한다.

파일 쓰기는 임시 파일 → 검사 → 새 버전 경로로 확정 → 메타데이터 기록을 기본 후보로 삼는다. DB와 파일의 원자적 트랜잭션은 없으므로 중단 시 고아 파일·누락 메타데이터를 대조하는 복구 계약이 필요하다. 가져오기 원본 해시와 외부 원본 위치를 기록하고 승인 버전의 바이트는 불변으로 취급한다.

## 큐·크레딧 권고

작업 상태 후보: queued → running → succeeded / failed / cancelled / interrupted / outcome_unknown. 후보 생성과 검토·승인·게임 적용 상태를 별도로 둔다. 검증 실패는 생성 파일 소실과 같지 않다.

같은 작업 중복 제출을 식별하고, 모든 진입점에서 계정 단위 한도와 작업당 횟수 제한을 원자적으로 예약한다. 세부 단위와 수치는 T02 전 결정한다. 원격 과금 후 응답 유실은 자동 재시도로 중복 과금하지 않고 outcome_unknown으로 남겨 확인한다. 로컬 중복 방지는 서비스의 멱등성을 보장하지 않는다. 취소가 이미 소모된 크레딧 환불을 의미하지 않는다.

서비스 사용량 조회값, 사전 추정, 실제 확인 비용을 구분한다. 다른 프로그램이 같은 계정으로 사용한 비용까지 매니저의 한도로 통제할 수 없다. 서비스 측 API Key quota도 보조 수단으로 검토한다. 미설정 한도를 무제한으로 해석하지 않는다.

## 사람 승인·게임 적용 설계 게이트

이 절은 R12·R13을 충족하기 위한 권고이며 T05에서 실패 복구까지 확정한다.

1. AI는 후보·검증 결과와 적용 계획 초안만 제출한다.
2. GUI에서 사람이 후보, 버전 해시, 대상 경로·기존 파일, 변경 내용을 확인한다.
3. 승인 기록은 해당 계획에만 묶고 AI가 전달한 approved=true 같은 입력으로 만들 수 없게 한다.
4. 실행 직전 후보·대상 상태가 계획과 같은지 재검사한다. 변경되면 재승인을 받는다.
5. 기존 파일을 보존하고 적용 저널을 남긴 뒤 대상 파일을 교체한다.
6. 실패·중단 시 실제 파일·저널을 대조한다. 외부에서 새로 수정한 파일에 과거 복구본을 무조건 덮어쓰지 않는다.

CLI·MCP와 GUI가 같은 공통 정책을 통과해야 한다. 자동 호출에 적용 실행을 제공할지는 승인된 계획만 실행할 수 있는지 검증한 뒤 결정한다. 단순 클라이언트 이름이나 CLI --human 옵션을 신뢰 경계로 삼지 않는다. 같은 OS 사용자의 악성 프로세스까지 차단하는 보안 보장은 범위 밖이다.

## API·비밀정보·오디오

연결 모듈만 API Key를 읽고 GUI password 입력 이외의 조회·프로젝트 DB·인자·로그·내보내기에 Key를 노출하지 않는 구조를 검증한다. D05 위임 결정으로 Windows Credential Manager 현재 사용자 범위를 사용한다. silent DPAPI fallback은 넣지 않고 실제 Key·수명 검증은 T02다. 실제 API·계정 제한 근거는 API_RESEARCH.md를 따른다.

FFmpeg/ffprobe 호출은 셸 문자열 대신 인자 배열을 사용하고 원본과 다른 출력 경로를 쓴다. 재생 지원 형식과 변환 지원 형식은 다를 수 있으므로 WebView2 재생을 실제 파일로 검사한다. 기본 형식·음량/무음 임계값·루프 단위는 D08이며 임의 상수로 확정하지 않는다.

## 검증 게이트와 근거

T00-A: Windows GUI + 독립 CLI + stdio MCP, GUI 종료 후 작업, 두 클라이언트 경쟁, 강제 종료·재기동, 한글/공백 경로, 자격증명 보안, 실제 FFmpeg 파일 처리, 정확한 SHA의 Windows artifact·실행 결과를 확보한다. 실기 미확보는 기록하되 2026-11-20 후속 사용자 지시로 개발 진행을 막지 않는다.

공식 근거(2026-10-15 열람): [Tauri process model](https://tauri.app/concept/process-model/), [Windows prerequisites](https://tauri.app/start/prerequisites/), [SQLite WAL](https://www.sqlite.org/wal.html), [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio), [FFmpeg 배포 조건](https://www.ffmpeg.org/legal.html). 문서 지원 사실과 이 프로젝트의 실측을 구분한다.

초기 패키징은 포터블 ZIP을 선택했다. WebView2는 외부 준비, FFmpeg/ffprobe는 사용자 지정 경로/PATH로 사용하고 자동 설치/동봉하지 않는다. v0.10.0 포터블 공개 배포와 자체 코드 MIT가 승인됐다. ZIP에 LICENSE와 서드파티 고지를 포함한다.

## T01 실제 저장·명령 계약

[로컬 라이브러리 계약](docs/T01_LOCAL_LIBRARY.md)을 현재 구현 기준으로 사용한다. LOCALAPPDATA catalog와 사용자 선택 workspace의 프로젝트별 schema 1 SQLite/불변 버전 파일을 분리하고 모든 자료 명령에 project_id를 요구한다. 엔진의 단일 writer 스레드가 로컬 명령을 순차 처리하며 queued/running 중 정상 종료를 거절한다. import는 예상 SHA journal → 별도 복사/hash/sync → no-replace hard link 게시 → ready 기록 순서다. 중단 대조는 copying 버전에 한정하며 임의 파일/전원 장애 전체 복구를 보장하지 않는다. CLI schema와 MCP 17개 도구는 같은 명령 카탈로그·검증을 사용한다. 상세 필드/byte 제한/페이지/preview/오류 경계는 위 계약을 따른다. 계정 예산·원격 작업 큐와 별개다.

## T02 실제 계정·큐 계약

[생성 계약](docs/T02_GENERATION.md)을 현재 구현 기준으로 사용한다. catalog schema 2에 계정/workspace identity·공유 한도·불변 요청 snapshot과 attempted 상태를 저장한다. 프로젝트 DB는 schema 1이다. Windows Credential Manager만 실제 Key와 유료 허용/한도 정책을 보관하고 CLI/MCP는 credential 입력을 받지 않는다. D09 숫자 미설정은 거절이며 실제 청구액 상한을 보장하지 않는다.

단일 writer의 timeout tick으로 persistent 큐를 실행하고 status/job.get/list를 원격 요청과 분리한다. POST 직전 attempted를 기록하며 원격 자동 재시도가 없다. output_ready spool을 T01 journal로 후보 등록하고 재기동 시 미완료 요청을 자동 재전송하지 않는다. 상세 한도 유지·취소/복구·오류·32개 명령/31개 MCP 도구는 T02 계약을 따른다. 과거 T01의 원격 큐 미포함/17개 도구 표기는 v0.2.0 기반 설명이다.

## T03 실제 편집·분석 계약

[편집/분석 계약](docs/T03_AUDIO.md)에 따라 catalog schema 3에 도구 경로/hash/version과 프로젝트별 operation snapshot·입력 hash·상태/결과를 추가했다. 프로젝트 DB는 schema 1이다. FFmpeg/ffprobe는 명시적인 신뢰 경로로 설정하며 shell 없이 제한된 인자/timeout/출력 크기로 실행한다. 현재 local audio 명령은 writer에서 동기 실행하며 status는 분리된다. 장시간 async·취소는 후속이다.

출력/검사 수치는 호출마다 명시하고 D08의 제품 기본값을 만들지 않는다. decoded 첫 스트림의 채널별 샘플을 유지해 peak/RMS/quiet/파형·loop seam을 측정한다. 후보는 별도 출력·hash/output_ready → T01 journal 등록 순서로 저장하고 원본/부모/게임 파일을 보존한다. 처리 중 엔진 종료는 interrupted, 수신 완료 파일은 명시적 등록 복구 대상이다. 검증 수치는 주관 적합성/승인과 별개다. 총 39개 명령/MCP 38개 도구가 같은 검증을 사용한다. 과거 절의 schema/명령 수는 해당 버전 기반이다.

## T04 비동기 오디오 보강

[비동기 큐/취소 계약](docs/T04_ASYNC_AUDIO.md)에 따라 catalog schema 4에 cancel_requested/phase/tools_snapshot을 추가했다. 기존 동기 명령은 유지하고 audio.submit은 동일 편집/분석 입력을 정규화하여 즉시 예약한다. 실행 당시 도구/hash·입력 버전을 고정하고 단일 엔진 실행기가 큐를 처리한다. 짧은 제출/상태 조회/취소는 migration/재시작 정리를 하지 않는 별도 catalog 연결로 처리한다.

취소 플래그를 외부 프로세스/PCM 측정·단계 사이에서 대조하고 output_ready 전환/분석 완료 기록과 원자적으로 조정한다. output_ready 이후에는 취소 대신 등록/복구를 보존한다. 재기동 자동 재생은 없고 큐/실행은 interrupted 또는 이미 취소 요청됐으면 cancelled다. 실행 중 status와 audio 제출/조회/취소를 사용할 수 있으며 다른 일반 명령은 계속 직렬일 수 있다. 전체 41개 공통 명령/MCP 40개 도구다. T04 실제 AI 클라이언트 호환·검토 제출과 T05 승인/게임 적용은 별도다.

## T04 검토 제출·이력 보강

[검토 계약](docs/T04_REVIEW.md)에 따라 v0.6 catalog schema 5의 reviews에 불변 요청·후보 SHA/metadata·선택 requirement/검사 보고서 근거와 pending/withdrawn 상태를 저장한다. 제출은 실제 후보 파일 hash를 대조하고 get은 과거 snapshot, check는 현재 파일/연결 자료 대조다. 승인/게임 적용 경로는 없다. review.get/list·asset.history는 별도 RO 연결이고 나머지는 일반 writer다. 생성/편집/검사/검토 이력은 category_then_identifier로 페이지 처리하며 시간순을 주장하지 않는다. 총 47개 명령/MCP 46개 도구다.

## T04 선택형 로컬 작업 정의 클라이언트

v0.7의 [자동화 계약](docs/T04_AUTOMATION.md)에 따라 core/DB schema를 바꾸지 않고 CLI offline validate와 선택형 Python 클라이언트를 추가했다. 고정된 로컬 원본/후보/검사/검토 흐름이며 임의 명령·유료 생성·승인·게임 출력은 받지 않는다. 실행 전 공통 validator로 모든 요청을 검사하고 CLI stdin 또는 순차 MCP stdio로 실행한다. 타임아웃/중단은 결과 미확인으로 반환하고 서버 작업을 자동 취소/재전송하지 않는다. 불변 작업 ID와 hash 대조는 기존 core가 소유한다. GUI 변경은 없다.

## T04 여러 사운드 작업 정의

v0.8 [batch 계약](docs/T04_BATCH.md)은 기존 단일 recipe를 클라이언트에서 순차 조합한다. 모든 요청의 offline 공통 검증·공유 source 일치/후보 예약·전역 operation/review ID 충돌을 실행 전에 검사한다. 각 항목은 독립 CLI/MCP 세션을 쓰고 core가 실제 파일/상태/해시/ID 대조를 소유한다. 결과는 JSON 또는 항목별 JSONL이며 승인/복구 journal이 아니다. 결과 확정 오류만 명시적 keep-going으로 이어가고 통신/불확실 결과는 항상 멈춘다. 전체 transaction·롤백·checkpoint skip·새 ID 자동 발급은 없다. UI/DB schema/공통 도구 수를 유지한다.

## T04 Linux headless 실행 확장 (v0.9)

현재 Codex Linux 환경의 native 호출을 위해 [local Unix socket/전용 private root 계약](docs/T04_LINUX_HEADLESS.md)을 추가했다. Windows GUI·SID/named pipe·Credential Manager 선택은 유지한다. storage worker/dispatch/serve를 공통 engine 모듈로 추출해 Linux도 같은 큐·취소·검토·무재생 정책을 사용한다. Linux는 명시한 DK_SOUND_ROOT별 flock/0700 root/0600 socket 및 peer UID 대조를 사용한다. 원격 서버·Linux GUI·실제 provider 인증/HTTP fallback은 추가하지 않았다.

## T02 Linux 인증/HTTP (v0.10)

[T02 Linux 계약](docs/T02_LINUX_PROVIDER.md)에 따라 engine 전용 stdin 세션(메모리/단일 계정/명시 TTL·한도)과 고정 ElevenLabs HTTPS·retry/redirect/proxy 차단을 추가한다. Windows D05/D06·공통 명령/큐/schema는 유지한다. key는 CLI/MCP/일반 IPC에 넣지 않고 default autostart는 인증 없이 유지한다. Linux의 metadata 전용 session smoke와 런타임 생성 인증서의 로컬 TLS 검사로 실제 유료 서비스와 분리해 검증한다.

## Windows/NAS 파일 입력 확장

사용자는 Windows에서 NAS 파일을 편집하고 Codex는 Docker에서 실행하므로 명시적인 설정 파일 입력을 요청했다. [계약/절차](docs/WINDOWS_NAS_SETUP.md). linux_session.py --config의 strict bounded JSON·UTF-8 BOM/CRLF·NAS mode 표시 허용과 Docker-local runtime을 추가한다. 실제 elevenlabs.local.json/백업은 Git 제외하고 예제는 key 빈 값·생성 false/한도 0으로 둔다. 기존 입력/엔진 정책·공통 명령/schema/GUI는 유지한다. 실제 키 파일을 출력/수정하지 않으며 입력 경로의 원본을 유지한다.
