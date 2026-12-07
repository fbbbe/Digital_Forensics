# 디지털 포렌식 증거 관리

## 로컬 실행

프로젝트 루트에서 터미널을 세 개 열고 실행합니다.

1. 블록체인 노드 실행

   ```sh
   cd blockchain
   npm ci
   npx hardhat node
   ```

2. 증거 등록 계약 배포 후 API 실행

   ```sh
   cd blockchain
   npx hardhat ignition deploy ignition/modules/EvidenceRegistry.ts --network localhost
   cd ../backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn app.main:app --reload
   ```

   배포 주소가 달라지면 `backend/.env`의 `CONTRACT_ADDRESS`에 반영합니다. 기본 RPC 주소는 `http://127.0.0.1:8545`입니다.

3. 프런트엔드 실행

   ```sh
   python3 -m http.server 5500 --bind 127.0.0.1 --directory frontend
   ```

   브라우저에서 [http://127.0.0.1:5500](http://127.0.0.1:5500)을 엽니다.

## 기록과 파일 보관

- 지갑으로 담당자 프로필을 저장하고 증거를 등록할 수 있습니다. 등록 및 인수인계에는 MetaMask 트랜잭션 승인이 필요합니다.
- 등록 해시와 담당자 변경은 블록체인에 기록합니다. 사건 메타데이터, 지갑에 연결한 담당자 정보, 서명한 검증 이력은 `backend/storage/workspace.sqlite3`에 보관합니다.
- 원본은 `backend/storage/evidence_blobs/`에 보관합니다. 이전 버전의 `backend/storage/evidence/`도 등록 해시가 일치하면 다운로드할 수 있습니다. 원본 다운로드는 현재 담당자의 지갑으로 본인 확인한 뒤 진행합니다.
- 대시보드는 현재 연결된 증거 등록 계약의 기록을 집계합니다. 변조 탐지 건수는 본인 확인 후 기록한 SHA-256 불일치 검증을 셉니다.
