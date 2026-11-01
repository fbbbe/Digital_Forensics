// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract EvidenceRegistry {

    // 하나의 증거 정보
    struct Evidence {
        string evidenceId;
        string fileHash;
        address registrant;
        address currentCustodian;
        uint256 registeredAt;
        bool exists;
    }

    // 증거 인수인계 기록
    struct TransferRecord {
        address from;
        address to;
        uint256 transferredAt;
    }

    // Evidence ID => Evidence 정보
    mapping(string => Evidence) private evidences;

    // Evidence ID => 인수인계 기록 배열
    mapping(string => TransferRecord[]) private histories;


    // 증거 등록 이벤트
    event EvidenceRegistered(
        string evidenceId,
        string fileHash,
        address registrant,
        uint256 registeredAt
    );

    // 증거 인수인계 이벤트
    event EvidenceTransferred(
        string evidenceId,
        address from,
        address to,
        uint256 transferredAt
    );


    // 증거 등록
    function registerEvidence(
        string memory _evidenceId,
        string memory _fileHash
    ) public {

        require(
            !evidences[_evidenceId].exists,
            "Evidence already exists"
        );

        evidences[_evidenceId] = Evidence({
            evidenceId: _evidenceId,
            fileHash: _fileHash,
            registrant: msg.sender,
            currentCustodian: msg.sender,
            registeredAt: block.timestamp,
            exists: true
        });

        emit EvidenceRegistered(
            _evidenceId,
            _fileHash,
            msg.sender,
            block.timestamp
        );
    }


    // 증거 인수인계
    function transferEvidence(
        string memory _evidenceId,
        address _newCustodian
    ) public {

        require(
            evidences[_evidenceId].exists,
            "Evidence does not exist"
        );

        require(
            evidences[_evidenceId].currentCustodian == msg.sender,
            "Only current custodian can transfer"
        );

        require(
            _newCustodian != address(0),
            "Invalid address"
        );

        address previousCustodian =
            evidences[_evidenceId].currentCustodian;

        histories[_evidenceId].push(
            TransferRecord({
                from: previousCustodian,
                to: _newCustodian,
                transferredAt: block.timestamp
            })
        );

        evidences[_evidenceId].currentCustodian =
            _newCustodian;

        emit EvidenceTransferred(
            _evidenceId,
            previousCustodian,
            _newCustodian,
            block.timestamp
        );
    }


    // 증거 정보 조회
    function getEvidence(
        string memory _evidenceId
    ) public view returns (Evidence memory) {

        require(
            evidences[_evidenceId].exists,
            "Evidence does not exist"
        );

        return evidences[_evidenceId];
    }


    // 인수인계 이력 조회
    function getHistory(
        string memory _evidenceId
    ) public view returns (TransferRecord[] memory) {

        require(
            evidences[_evidenceId].exists,
            "Evidence does not exist"
        );

        return histories[_evidenceId];
    }
}