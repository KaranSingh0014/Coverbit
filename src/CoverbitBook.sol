// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, euint128, externalEuint8, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {CoverbitMarkOracle} from "./CoverbitMarkOracle.sol";

/// @title CoverbitBook
/// @notice Confidential hedge-and-risk book. Inventory, hedge, collateral, entry,
///         and limits stay encrypted. A lender sees three public bits.
///         Failed risk checks do not revert on secret values.
contract CoverbitBook is ZamaMultiChainConfig {
    uint8 public constant SIDE_SHORT = 0;
    uint8 public constant SIDE_LONG = 1;
    uint128 public constant BPS = 10_000;

    CoverbitMarkOracle public immutable oracle;
    bytes32 public immutable marketId;

    struct Book {
        bool open;
        address auditor;
        uint64 recordedAt;
        uint64 computedAt;
        uint64 bitsRequestedAt;
        uint64 bitsPublishedAt;
        bool bitsRequested;
        bool bitsPublished;
        bool hedgePass;
        bool leveragePass;
        bool drawdownPass;
        euint64 inventory;
        euint64 hedgeSize;
        euint8 hedgeSide;
        euint64 collateral;
        euint64 entryPrice;
        euint64 hedgeMinBps;
        euint64 hedgeMaxBps;
        euint64 leverageCap;
        euint64 drawdownCapBps;
        ebool hedgeOk;
        ebool leverageOk;
        ebool drawdownOk;
    }

    struct PublicState {
        bool open;
        address auditor;
        bytes32 market;
        uint64 mark;
        uint64 recordedAt;
        uint64 computedAt;
        uint64 bitsRequestedAt;
        uint64 bitsPublishedAt;
        bool bitsRequested;
        bool bitsPublished;
        bool hedgePass;
        bool leveragePass;
        bool drawdownPass;
    }

    mapping(address owner => Book) private _books;

    event BookOpened(address indexed owner, bytes32 indexed marketId);
    event BookRecorded(address indexed owner, uint64 recordedAt);
    event AuditorSet(address indexed owner, address indexed auditor);
    event RiskComputed(address indexed owner, uint64 mark, uint64 computedAt);
    event BitsRequested(address indexed owner, bytes32 hedgeHandle, bytes32 leverageHandle, bytes32 drawdownHandle);
    event BitsPublished(
        address indexed owner, bool hedgePass, bool leveragePass, bool drawdownPass, uint64 bitsPublishedAt
    );

    error BookMissing();
    error BookExists();
    error NotOwner();
    error ZeroAddress();
    error BitsAlreadyRequested();
    error BitsNotRequested();
    error BitsAlreadyPublished();
    error RiskNotComputed();
    error MarkMissing();

    constructor(CoverbitMarkOracle oracle_) {
        oracle = oracle_;
        marketId = oracle_.marketId();
    }

    function openBook() external {
        Book storage book = _books[msg.sender];
        if (book.open) revert BookExists();
        book.open = true;
        book.recordedAt = uint64(block.timestamp);
        emit BookOpened(msg.sender, marketId);
    }

    function setInventory(externalEuint64 valueEnc, bytes calldata inputProof) external {
        Book storage book = _requireBook(msg.sender);
        book.inventory = FHE.fromExternal(valueEnc, inputProof);
        _allowField(book.inventory, book, msg.sender);
        _touch(book);
    }

    function setHedge(
        externalEuint64 sizeEnc,
        bytes calldata sizeProof,
        externalEuint8 sideEnc,
        bytes calldata sideProof
    ) external {
        Book storage book = _requireBook(msg.sender);
        book.hedgeSize = FHE.fromExternal(sizeEnc, sizeProof);
        book.hedgeSide = FHE.fromExternal(sideEnc, sideProof);
        _allowField(book.hedgeSize, book, msg.sender);
        FHE.allowThis(book.hedgeSide);
        FHE.allow(book.hedgeSide, msg.sender);
        if (book.auditor != address(0)) FHE.allow(book.hedgeSide, book.auditor);
        _touch(book);
    }

    function setCollateral(externalEuint64 valueEnc, bytes calldata inputProof) external {
        Book storage book = _requireBook(msg.sender);
        book.collateral = FHE.fromExternal(valueEnc, inputProof);
        _allowField(book.collateral, book, msg.sender);
        _touch(book);
    }

    function setEntryPrice(externalEuint64 valueEnc, bytes calldata inputProof) external {
        Book storage book = _requireBook(msg.sender);
        book.entryPrice = FHE.fromExternal(valueEnc, inputProof);
        _allowField(book.entryPrice, book, msg.sender);
        _touch(book);
    }

    function setHedgeBand(
        externalEuint64 minEnc,
        bytes calldata minProof,
        externalEuint64 maxEnc,
        bytes calldata maxProof
    ) external {
        Book storage book = _requireBook(msg.sender);
        book.hedgeMinBps = FHE.fromExternal(minEnc, minProof);
        book.hedgeMaxBps = FHE.fromExternal(maxEnc, maxProof);
        _allowField(book.hedgeMinBps, book, msg.sender);
        _allowField(book.hedgeMaxBps, book, msg.sender);
        _touch(book);
    }

    function setLeverageCap(externalEuint64 valueEnc, bytes calldata inputProof) external {
        Book storage book = _requireBook(msg.sender);
        book.leverageCap = FHE.fromExternal(valueEnc, inputProof);
        _allowField(book.leverageCap, book, msg.sender);
        _touch(book);
    }

    function setDrawdownCap(externalEuint64 valueEnc, bytes calldata inputProof) external {
        Book storage book = _requireBook(msg.sender);
        book.drawdownCapBps = FHE.fromExternal(valueEnc, inputProof);
        _allowField(book.drawdownCapBps, book, msg.sender);
        _touch(book);
    }

    function setAuditor(address auditor) external {
        Book storage book = _requireBook(msg.sender);
        if (auditor == address(0)) revert ZeroAddress();
        book.auditor = auditor;
        _allowAll(book, auditor);
        if (book.computedAt != 0) _allowBits(book, msg.sender);
        emit AuditorSet(msg.sender, auditor);
    }

    /// @notice Recompute encrypted risk against the public mark. Anyone may call.
    ///         Secret failures become encrypted false bits. Nothing reverts on a secret.
    function computeRisk(address owner) external {
        Book storage book = _requireBook(owner);
        uint64 mark = oracle.mark();
        if (mark == 0) revert MarkMissing();

        book.hedgeOk = _hedgeOk(book);
        book.leverageOk = _leverageOk(book, mark);
        book.drawdownOk = _drawdownOk(book, mark);
        _allowBits(book, owner);

        _resetPublished(book);
        book.computedAt = uint64(block.timestamp);
        emit RiskComputed(owner, mark, book.computedAt);
    }

    /// @notice Owner marks the three result bits publicly decryptable. Book fields stay private.
    function requestBits() external {
        Book storage book = _requireBook(msg.sender);
        if (book.computedAt == 0) revert RiskNotComputed();
        if (book.bitsRequested) revert BitsAlreadyRequested();

        FHE.makePubliclyDecryptable(book.hedgeOk);
        FHE.makePubliclyDecryptable(book.leverageOk);
        FHE.makePubliclyDecryptable(book.drawdownOk);

        book.bitsRequested = true;
        book.bitsRequestedAt = uint64(block.timestamp);
        emit BitsRequested(
            msg.sender, FHE.toBytes32(book.hedgeOk), FHE.toBytes32(book.leverageOk), FHE.toBytes32(book.drawdownOk)
        );
    }

    /// @notice Publish the three bits after KMS decryption. Verifies with FHE.checkSignatures.
    function publishBits(bool hedgePass, bool leveragePass, bool drawdownPass, bytes calldata decryptionProof)
        external
    {
        Book storage book = _requireBook(msg.sender);
        if (!book.bitsRequested) revert BitsNotRequested();
        if (book.bitsPublished) revert BitsAlreadyPublished();

        bytes32[] memory handles = new bytes32[](3);
        handles[0] = FHE.toBytes32(book.hedgeOk);
        handles[1] = FHE.toBytes32(book.leverageOk);
        handles[2] = FHE.toBytes32(book.drawdownOk);
        FHE.checkSignatures(handles, abi.encode(hedgePass, leveragePass, drawdownPass), decryptionProof);

        book.hedgePass = hedgePass;
        book.leveragePass = leveragePass;
        book.drawdownPass = drawdownPass;
        book.bitsPublished = true;
        book.bitsPublishedAt = uint64(block.timestamp);
        emit BitsPublished(msg.sender, hedgePass, leveragePass, drawdownPass, book.bitsPublishedAt);
    }

    function isOpen(address owner) external view returns (bool) {
        return _books[owner].open;
    }

    function publishedBits(address owner)
        external
        view
        returns (bool bitsPublished, bool hedgePass, bool leveragePass, bool drawdownPass)
    {
        Book storage book = _books[owner];
        return (book.bitsPublished, book.hedgePass, book.leveragePass, book.drawdownPass);
    }

    /// @notice Handles a client needs to request public decryption of the three bits.
    ///         Returns zero handles until risk has been computed.
    function bitHandles(address owner)
        external
        view
        returns (bytes32 hedgeHandle, bytes32 leverageHandle, bytes32 drawdownHandle)
    {
        Book storage book = _books[owner];
        return (FHE.toBytes32(book.hedgeOk), FHE.toBytes32(book.leverageOk), FHE.toBytes32(book.drawdownOk));
    }

    function auditorOf(address owner) external view returns (address) {
        return _books[owner].auditor;
    }

    function publicState(address owner) external view returns (PublicState memory state) {
        Book storage book = _books[owner];
        state.open = book.open;
        state.auditor = book.auditor;
        state.market = marketId;
        state.mark = oracle.mark();
        state.recordedAt = book.recordedAt;
        state.computedAt = book.computedAt;
        state.bitsRequestedAt = book.bitsRequestedAt;
        state.bitsPublishedAt = book.bitsPublishedAt;
        state.bitsRequested = book.bitsRequested;
        state.bitsPublished = book.bitsPublished;
        state.hedgePass = book.hedgePass;
        state.leveragePass = book.leveragePass;
        state.drawdownPass = book.drawdownPass;
    }

    function inventoryOf(address owner) external view returns (euint64) {
        return _books[owner].inventory;
    }

    function hedgeSizeOf(address owner) external view returns (euint64) {
        return _books[owner].hedgeSize;
    }

    function hedgeSideOf(address owner) external view returns (euint8) {
        return _books[owner].hedgeSide;
    }

    function collateralOf(address owner) external view returns (euint64) {
        return _books[owner].collateral;
    }

    function entryPriceOf(address owner) external view returns (euint64) {
        return _books[owner].entryPrice;
    }

    function hedgeMinBpsOf(address owner) external view returns (euint64) {
        return _books[owner].hedgeMinBps;
    }

    function hedgeMaxBpsOf(address owner) external view returns (euint64) {
        return _books[owner].hedgeMaxBps;
    }

    function leverageCapOf(address owner) external view returns (euint64) {
        return _books[owner].leverageCap;
    }

    function drawdownCapBpsOf(address owner) external view returns (euint64) {
        return _books[owner].drawdownCapBps;
    }

    function hedgeOkOf(address owner) external view returns (ebool) {
        return _books[owner].hedgeOk;
    }

    function leverageOkOf(address owner) external view returns (ebool) {
        return _books[owner].leverageOk;
    }

    function drawdownOkOf(address owner) external view returns (ebool) {
        return _books[owner].drawdownOk;
    }

    function _hedgeOk(Book storage book) private returns (ebool) {
        euint128 inventory = FHE.asEuint128(book.inventory);
        euint128 hedgeScaled = FHE.mul(FHE.asEuint128(book.hedgeSize), BPS);
        euint128 minNeed = FHE.mul(FHE.asEuint128(book.hedgeMinBps), inventory);
        euint128 maxNeed = FHE.mul(FHE.asEuint128(book.hedgeMaxBps), inventory);
        ebool inBand = FHE.and(FHE.ge(hedgeScaled, minNeed), FHE.le(hedgeScaled, maxNeed));
        return FHE.and(FHE.gt(book.inventory, uint64(0)), inBand);
    }

    function _leverageOk(Book storage book, uint64 mark) private returns (ebool) {
        euint128 notional = FHE.mul(FHE.asEuint128(book.inventory), uint128(mark));
        euint128 capNotional = FHE.mul(FHE.asEuint128(book.leverageCap), FHE.asEuint128(book.collateral));
        return FHE.and(FHE.gt(book.collateral, uint64(0)), FHE.le(notional, capNotional));
    }

    function _drawdownOk(Book storage book, uint64 mark) private returns (ebool) {
        euint128 netLoss = _netLoss(book, mark);
        euint128 capLoss = FHE.mul(FHE.asEuint128(book.drawdownCapBps), FHE.asEuint128(book.collateral));
        return FHE.and(FHE.gt(book.collateral, uint64(0)), FHE.le(FHE.mul(netLoss, BPS), capLoss));
    }

    function _netLoss(Book storage book, uint64 mark) private returns (euint128) {
        euint128 entry = FHE.asEuint128(book.entryPrice);
        euint128 markEnc = FHE.asEuint128(uint128(mark));
        ebool markBelowEntry = FHE.lt(markEnc, entry);
        euint128 absMove = FHE.select(markBelowEntry, FHE.sub(entry, markEnc), FHE.sub(markEnc, entry));
        euint128 totalLoss =
            FHE.add(_spotLoss(book, markBelowEntry, absMove), _hedgeLoss(book, markBelowEntry, absMove));
        euint128 totalGain =
            FHE.add(_spotGain(book, markBelowEntry, absMove), _hedgeGain(book, markBelowEntry, absMove));
        return FHE.select(FHE.gt(totalLoss, totalGain), FHE.sub(totalLoss, totalGain), FHE.asEuint128(uint128(0)));
    }

    function _spotLoss(Book storage book, ebool markBelowEntry, euint128 absMove) private returns (euint128) {
        euint128 spotMove = FHE.mul(absMove, FHE.asEuint128(book.inventory));
        return FHE.select(markBelowEntry, spotMove, FHE.asEuint128(uint128(0)));
    }

    function _spotGain(Book storage book, ebool markBelowEntry, euint128 absMove) private returns (euint128) {
        euint128 spotMove = FHE.mul(absMove, FHE.asEuint128(book.inventory));
        return FHE.select(markBelowEntry, FHE.asEuint128(uint128(0)), spotMove);
    }

    function _hedgeLoss(Book storage book, ebool markBelowEntry, euint128 absMove) private returns (euint128) {
        euint128 hedgeMove = FHE.mul(absMove, FHE.asEuint128(book.hedgeSize));
        euint128 zero = FHE.asEuint128(uint128(0));
        ebool hedgeShort = FHE.eq(book.hedgeSide, SIDE_SHORT);
        return FHE.select(
            hedgeShort, FHE.select(markBelowEntry, zero, hedgeMove), FHE.select(markBelowEntry, hedgeMove, zero)
        );
    }

    function _hedgeGain(Book storage book, ebool markBelowEntry, euint128 absMove) private returns (euint128) {
        euint128 hedgeMove = FHE.mul(absMove, FHE.asEuint128(book.hedgeSize));
        euint128 zero = FHE.asEuint128(uint128(0));
        ebool hedgeShort = FHE.eq(book.hedgeSide, SIDE_SHORT);
        return FHE.select(
            hedgeShort, FHE.select(markBelowEntry, hedgeMove, zero), FHE.select(markBelowEntry, zero, hedgeMove)
        );
    }

    function _allowBits(Book storage book, address owner) private {
        FHE.allowThis(book.hedgeOk);
        FHE.allowThis(book.leverageOk);
        FHE.allowThis(book.drawdownOk);
        FHE.allow(book.hedgeOk, owner);
        FHE.allow(book.leverageOk, owner);
        FHE.allow(book.drawdownOk, owner);
        if (book.auditor != address(0)) {
            FHE.allow(book.hedgeOk, book.auditor);
            FHE.allow(book.leverageOk, book.auditor);
            FHE.allow(book.drawdownOk, book.auditor);
        }
    }

    function _requireBook(address owner) private view returns (Book storage book) {
        book = _books[owner];
        if (!book.open) revert BookMissing();
    }

    function _allowField(euint64 value, Book storage book, address owner) private {
        if (!FHE.isInitialized(value)) return;
        FHE.allowThis(value);
        FHE.allow(value, owner);
        if (book.auditor != address(0)) FHE.allow(value, book.auditor);
    }

    function _allowUint64(euint64 value, address account) private {
        if (!FHE.isInitialized(value)) return;
        FHE.allowThis(value);
        FHE.allow(value, account);
    }

    function _allowAll(Book storage book, address account) private {
        _allowUint64(book.inventory, account);
        _allowUint64(book.hedgeSize, account);
        if (FHE.isInitialized(book.hedgeSide)) {
            FHE.allowThis(book.hedgeSide);
            FHE.allow(book.hedgeSide, account);
        }
        _allowUint64(book.collateral, account);
        _allowUint64(book.entryPrice, account);
        _allowUint64(book.hedgeMinBps, account);
        _allowUint64(book.hedgeMaxBps, account);
        _allowUint64(book.leverageCap, account);
        _allowUint64(book.drawdownCapBps, account);
    }

    function _touch(Book storage book) private {
        _resetBits(book);
        book.recordedAt = uint64(block.timestamp);
        emit BookRecorded(msg.sender, book.recordedAt);
    }

    function _resetBits(Book storage book) private {
        book.computedAt = 0;
        _resetPublished(book);
    }

    function _resetPublished(Book storage book) private {
        book.bitsRequested = false;
        book.bitsPublished = false;
        book.bitsRequestedAt = 0;
        book.bitsPublishedAt = 0;
        book.hedgePass = false;
        book.leveragePass = false;
        book.drawdownPass = false;
    }
}
