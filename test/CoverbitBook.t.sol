// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ebool, externalEuint8, externalEuint64} from "encrypted-types/EncryptedTypes.sol";
import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Plaintexts} from "@fhevm/forge/LibPlaintexts.sol";
import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {CoverbitBook} from "../src/CoverbitBook.sol";
import {CoverbitMarkOracle} from "../src/CoverbitMarkOracle.sol";

contract CoverbitBookTest is TestFhevm {
    CoverbitMarkOracle internal oracle;
    CoverbitBook internal book;

    address internal owner;
    uint256 internal ownerKey;
    address internal stranger;
    uint256 internal strangerKey;
    address internal auditor;
    uint256 internal auditorKey;

    bytes32 internal constant MARKET = keccak256("BNB-USD-TEST");

    struct ClearBook {
        uint64 inventory;
        uint64 hedgeSize;
        uint8 hedgeSide;
        uint64 collateral;
        uint64 entryPrice;
        uint64 hedgeMinBps;
        uint64 hedgeMaxBps;
        uint64 leverageCap;
        uint64 drawdownCapBps;
    }

    function setUp() public override {
        super.setUp();
        (owner, ownerKey) = makeAddrAndKey("owner");
        (stranger, strangerKey) = makeAddrAndKey("stranger");
        (auditor, auditorKey) = makeAddrAndKey("auditor");

        oracle = new CoverbitMarkOracle(MARKET, address(this), 600);
        book = new CoverbitBook(oracle);
    }

    function test_oracleKeeperCanRotate() public {
        address next = makeAddr("next-keeper");
        oracle.setKeeper(next);
        assertEq(oracle.keeper(), next);
        vm.prank(next);
        oracle.setMark(610);
        assertEq(oracle.mark(), 610);
    }

    function test_encryptAndStoreBook() public {
        _openAndRecord(owner, _healthyBook());

        assertTrue(book.isOpen(owner));
        assertEq(decrypt(book.inventoryOf(owner), address(book), ownerKey), 100);
        assertEq(decrypt(book.hedgeSizeOf(owner), address(book), ownerKey), 95);
        assertEq(decrypt(book.hedgeSideOf(owner), address(book), ownerKey), 0);
        assertEq(decrypt(book.collateralOf(owner), address(book), ownerKey), 30_000);
        assertEq(decrypt(book.entryPriceOf(owner), address(book), ownerKey), 620);
    }

    function test_ownerCanDecryptStoredInventory() public {
        _openAndRecord(owner, _healthyBook());
        uint64 inventory = decrypt(book.inventoryOf(owner), address(book), "owner");
        assertEq(inventory, 100);
    }

    function test_strangerCannotDecryptInventory() public {
        _openAndRecord(owner, _healthyBook());
        bytes32 handle = euint64.unwrap(book.inventoryOf(owner));
        vm.expectRevert();
        this.tryUserDecrypt(handle, strangerKey);
    }

    function test_auditorCanDecryptAfterGrant() public {
        _openAndRecord(owner, _healthyBook());

        bytes32 handle = euint64.unwrap(book.inventoryOf(owner));
        vm.expectRevert();
        this.tryUserDecrypt(handle, auditorKey);

        vm.prank(owner);
        book.setAuditor(auditor);

        assertEq(decrypt(book.inventoryOf(owner), address(book), auditorKey), 100);
        assertEq(book.auditorOf(owner), auditor);
    }

    function test_passBitsForHealthyHedge() public {
        _openAndRecord(owner, _healthyBook());
        _computeAndRequest(owner);

        assertTrue(decryptPublic(book.hedgeOkOf(owner)));
        assertTrue(decryptPublic(book.leverageOkOf(owner)));
        assertTrue(decryptPublic(book.drawdownOkOf(owner)));
    }

    function test_failBitWhenHedgeRatioOutsideBand() public {
        ClearBook memory inputs = _healthyBook();
        inputs.hedgeSize = 10; // 10% hedge vs 80-100% band
        _openAndRecord(owner, inputs);
        _computeAndRequest(owner);

        assertFalse(decryptPublic(book.hedgeOkOf(owner)));
        assertTrue(decryptPublic(book.leverageOkOf(owner)));
        assertTrue(decryptPublic(book.drawdownOkOf(owner)));
    }

    function test_failBitWhenLeverageOverCap() public {
        ClearBook memory inputs = _healthyBook();
        inputs.collateral = 10_000; // notional 60_000 / 10_000 = 6x vs cap 3x
        _openAndRecord(owner, inputs);
        _computeAndRequest(owner);

        assertTrue(decryptPublic(book.hedgeOkOf(owner)));
        assertFalse(decryptPublic(book.leverageOkOf(owner)));
    }

    function test_failBitWhenDrawdownOverCap() public {
        ClearBook memory inputs = _healthyBook();
        inputs.hedgeSize = 0; // unhedged long, mark 600 vs entry 620
        inputs.hedgeMinBps = 0;
        inputs.hedgeMaxBps = 0;
        inputs.drawdownCapBps = 100; // 1% cap; loss is 2_000 / 30_000 = 6.67%
        _openAndRecord(owner, inputs);
        _computeAndRequest(owner);

        assertTrue(decryptPublic(book.hedgeOkOf(owner)));
        assertFalse(decryptPublic(book.drawdownOkOf(owner)));
    }

    function test_failedChecksDoNotRevertOnSecretValues() public {
        ClearBook memory inputs = _healthyBook();
        inputs.inventory = 0;
        inputs.collateral = 0;
        inputs.hedgeSize = 0;
        _openAndRecord(owner, inputs);

        vm.prank(stranger);
        book.computeRisk(owner);

        _computeAndRequest(owner);
        assertFalse(decryptPublic(book.hedgeOkOf(owner)));
        assertFalse(decryptPublic(book.leverageOkOf(owner)));
        assertFalse(decryptPublic(book.drawdownOkOf(owner)));
    }

    function test_publishBitsWithCheckSignatures() public {
        _openAndRecord(owner, _healthyBook());
        vm.prank(owner);
        book.computeRisk(owner);
        vm.prank(owner);
        book.requestBits();

        bytes32[] memory handles = new bytes32[](3);
        handles[0] = eboolUnwrap(book.hedgeOkOf(owner));
        handles[1] = eboolUnwrap(book.leverageOkOf(owner));
        handles[2] = eboolUnwrap(book.drawdownOkOf(owner));

        (PlaintextsWrap memory decoded, bytes memory proof) = _decryptThree(handles);
        vm.prank(owner);
        book.publishBits(decoded.hedge, decoded.leverage, decoded.drawdown, proof);

        (bool bitsPublished, bool hedgePass, bool leveragePass, bool drawdownPass) = book.publishedBits(owner);
        assertTrue(book.isOpen(owner));
        assertTrue(bitsPublished);
        assertTrue(hedgePass);
        assertTrue(leveragePass);
        assertTrue(drawdownPass);
    }

    function test_publishBitsRejectsForgedCleartext() public {
        _openAndRecord(owner, _healthyBook());
        vm.prank(owner);
        book.computeRisk(owner);
        vm.prank(owner);
        book.requestBits();

        bytes32[] memory handles = new bytes32[](3);
        handles[0] = eboolUnwrap(book.hedgeOkOf(owner));
        handles[1] = eboolUnwrap(book.leverageOkOf(owner));
        handles[2] = eboolUnwrap(book.drawdownOkOf(owner));
        (, bytes memory proof) = _decryptThree(handles);

        vm.prank(owner);
        vm.expectRevert();
        book.publishBits(false, true, true, proof);
    }

    function test_publicStateHidesNothingAboutBitsAndShowsMark() public {
        _openAndRecord(owner, _healthyBook());
        assertTrue(book.isOpen(owner));
        assertEq(book.auditorOf(owner), address(0));
        assertEq(book.marketId(), MARKET);
        assertEq(oracle.mark(), 600);
        assertEq(oracle.feedLabel(), "Coverbit labeled test oracle (simulated mark)");

        CoverbitBook.PublicState memory state = book.publicState(owner);
        assertTrue(state.open);
        assertEq(state.auditor, address(0));
        assertEq(state.market, MARKET);
        assertEq(state.mark, 600);
        assertGt(state.recordedAt, 0);
        assertEq(state.computedAt, 0);
        assertFalse(state.bitsRequested);
        assertFalse(state.bitsPublished);
    }

    function test_publicReadsDoNotRequireABook() public view {
        CoverbitBook.PublicState memory state = book.publicState(stranger);
        assertFalse(state.open);
        assertEq(state.market, MARKET);
        assertEq(state.mark, 600);
        assertFalse(state.bitsPublished);

        (bool bitsPublished, bool hedgePass, bool leveragePass, bool drawdownPass) = book.publishedBits(stranger);
        assertFalse(bitsPublished);
        assertFalse(hedgePass);
        assertFalse(leveragePass);
        assertFalse(drawdownPass);
        assertFalse(book.isOpen(stranger));
        assertEq(book.auditorOf(stranger), address(0));
    }

    function test_updateAfterPublishClearsStaleBits() public {
        _openAndRecord(owner, _healthyBook());
        vm.prank(owner);
        book.computeRisk(owner);
        vm.prank(owner);
        book.requestBits();

        bytes32[] memory handles = new bytes32[](3);
        handles[0] = eboolUnwrap(book.hedgeOkOf(owner));
        handles[1] = eboolUnwrap(book.leverageOkOf(owner));
        handles[2] = eboolUnwrap(book.drawdownOkOf(owner));
        (PlaintextsWrap memory decoded, bytes memory proof) = _decryptThree(handles);
        vm.prank(owner);
        book.publishBits(decoded.hedge, decoded.leverage, decoded.drawdown, proof);

        (bool bitsPublished,,,) = book.publishedBits(owner);
        assertTrue(bitsPublished);

        ClearBook memory next = _healthyBook();
        next.hedgeSize = 10;
        _setHedge(owner, next.hedgeSize, next.hedgeSide);

        CoverbitBook.PublicState memory state = book.publicState(owner);
        assertFalse(state.bitsPublished);
        assertFalse(state.bitsRequested);
        assertEq(state.computedAt, 0);
        assertEq(state.bitsPublishedAt, 0);
        assertFalse(state.hedgePass);
        assertFalse(state.leveragePass);
        assertFalse(state.drawdownPass);

        (bitsPublished,,,) = book.publishedBits(owner);
        assertFalse(bitsPublished);
    }

    function test_computeRiskAfterPublishClearsStaleBits() public {
        _openAndRecord(owner, _healthyBook());
        vm.prank(owner);
        book.computeRisk(owner);
        vm.prank(owner);
        book.requestBits();

        bytes32[] memory handles = new bytes32[](3);
        handles[0] = eboolUnwrap(book.hedgeOkOf(owner));
        handles[1] = eboolUnwrap(book.leverageOkOf(owner));
        handles[2] = eboolUnwrap(book.drawdownOkOf(owner));
        (PlaintextsWrap memory decoded, bytes memory proof) = _decryptThree(handles);
        vm.prank(owner);
        book.publishBits(decoded.hedge, decoded.leverage, decoded.drawdown, proof);

        vm.prank(owner);
        book.computeRisk(owner);

        CoverbitBook.PublicState memory state = book.publicState(owner);
        assertFalse(state.bitsPublished);
        assertFalse(state.bitsRequested);
        assertGt(state.computedAt, 0);
        (bool bitsPublished,,,) = book.publishedBits(owner);
        assertFalse(bitsPublished);
    }

    function test_auditorGrantBeforeRecordDoesNotRevert() public {
        vm.prank(owner);
        book.openBook();
        vm.prank(owner);
        book.setAuditor(auditor);
        assertEq(book.auditorOf(owner), auditor);

        _record(owner, _healthyBook());
        assertEq(decrypt(book.inventoryOf(owner), address(book), auditorKey), 100);
    }

    function test_bitHandlesMatchComputedBits() public {
        _openAndRecord(owner, _healthyBook());
        vm.prank(owner);
        book.computeRisk(owner);

        (bytes32 hedgeHandle, bytes32 leverageHandle, bytes32 drawdownHandle) = book.bitHandles(owner);
        assertEq(hedgeHandle, eboolUnwrap(book.hedgeOkOf(owner)));
        assertEq(leverageHandle, eboolUnwrap(book.leverageOkOf(owner)));
        assertEq(drawdownHandle, eboolUnwrap(book.drawdownOkOf(owner)));
    }

    function tryUserDecrypt(bytes32 handle, uint256 readerKey) external returns (uint64) {
        return decrypt(euint64.wrap(handle), address(book), readerKey);
    }

    function eboolUnwrap(ebool value) internal pure returns (bytes32) {
        return ebool.unwrap(value);
    }

    struct PlaintextsWrap {
        bool hedge;
        bool leverage;
        bool drawdown;
    }

    function _decryptThree(bytes32[] memory handles)
        internal
        returns (PlaintextsWrap memory decoded, bytes memory proof)
    {
        (Plaintexts memory clears, bytes memory decryptionProof) = decryptPublicWithSignatures(handles);
        decoded.hedge = clears.boolAt(0);
        decoded.leverage = clears.boolAt(1);
        decoded.drawdown = clears.boolAt(2);
        proof = decryptionProof;
    }

    function _healthyBook() internal pure returns (ClearBook memory inputs) {
        inputs.inventory = 100;
        inputs.hedgeSize = 95;
        inputs.hedgeSide = 0;
        inputs.collateral = 30_000;
        inputs.entryPrice = 620;
        inputs.hedgeMinBps = 8_000;
        inputs.hedgeMaxBps = 10_000;
        inputs.leverageCap = 3;
        inputs.drawdownCapBps = 1_500;
    }

    function _openAndRecord(address account, ClearBook memory inputs) internal {
        vm.prank(account);
        book.openBook();
        _record(account, inputs);
    }

    function _record(address account, ClearBook memory inputs) internal {
        _setInventory(account, inputs.inventory);
        _setHedge(account, inputs.hedgeSize, inputs.hedgeSide);
        _setCollateral(account, inputs.collateral);
        _setEntry(account, inputs.entryPrice);
        _setBand(account, inputs.hedgeMinBps, inputs.hedgeMaxBps);
        _setLeverageCap(account, inputs.leverageCap);
        _setDrawdownCap(account, inputs.drawdownCapBps);
    }

    function _setInventory(address account, uint64 value) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(value, address(book), account);
        vm.prank(account);
        book.setInventory(enc, proof);
    }

    function _setHedge(address account, uint64 size, uint8 side) internal {
        (externalEuint64 sizeEnc, bytes memory sizeProof) = encryptUint64(size, address(book), account);
        (externalEuint8 sideEnc, bytes memory sideProof) = encryptUint8(side, address(book), account);
        vm.prank(account);
        book.setHedge(sizeEnc, sizeProof, sideEnc, sideProof);
    }

    function _setCollateral(address account, uint64 value) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(value, address(book), account);
        vm.prank(account);
        book.setCollateral(enc, proof);
    }

    function _setEntry(address account, uint64 value) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(value, address(book), account);
        vm.prank(account);
        book.setEntryPrice(enc, proof);
    }

    function _setBand(address account, uint64 minBps, uint64 maxBps) internal {
        (externalEuint64 minEnc, bytes memory minProof) = encryptUint64(minBps, address(book), account);
        (externalEuint64 maxEnc, bytes memory maxProof) = encryptUint64(maxBps, address(book), account);
        vm.prank(account);
        book.setHedgeBand(minEnc, minProof, maxEnc, maxProof);
    }

    function _setLeverageCap(address account, uint64 value) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(value, address(book), account);
        vm.prank(account);
        book.setLeverageCap(enc, proof);
    }

    function _setDrawdownCap(address account, uint64 value) internal {
        (externalEuint64 enc, bytes memory proof) = encryptUint64(value, address(book), account);
        vm.prank(account);
        book.setDrawdownCap(enc, proof);
    }

    function _computeAndRequest(address account) internal {
        vm.prank(account);
        book.computeRisk(account);
        vm.prank(account);
        book.requestBits();
    }
}
