// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CoverbitMarkOracle
/// @notice Labeled test oracle. The mark is public. Positions are not.
///         This is not a live exchange feed and not a PancakeSwap read.
contract CoverbitMarkOracle {
    address public keeper;
    bytes32 public immutable marketId;
    uint64 public mark;
    uint64 public updatedAt;

    event MarkPosted(bytes32 indexed marketId, uint64 mark, uint64 updatedAt, address indexed keeper);
    event KeeperSet(address indexed previousKeeper, address indexed nextKeeper);

    error NotKeeper();
    error ZeroMark();
    error ZeroAddress();

    constructor(bytes32 marketId_, address keeper_, uint64 initialMark) {
        if (keeper_ == address(0)) revert ZeroAddress();
        if (initialMark == 0) revert ZeroMark();
        marketId = marketId_;
        keeper = keeper_;
        mark = initialMark;
        updatedAt = uint64(block.timestamp);
        emit MarkPosted(marketId_, initialMark, uint64(block.timestamp), keeper_);
    }

    function setKeeper(address next) external {
        if (msg.sender != keeper) revert NotKeeper();
        if (next == address(0)) revert ZeroAddress();
        address previous = keeper;
        keeper = next;
        emit KeeperSet(previous, next);
    }

    /// @notice Post a simulated public mark. Calldata is visible to every observer.
    function setMark(uint64 next) external {
        if (msg.sender != keeper) revert NotKeeper();
        if (next == 0) revert ZeroMark();
        mark = next;
        updatedAt = uint64(block.timestamp);
        emit MarkPosted(marketId, next, updatedAt, msg.sender);
    }

    /// @notice Human-readable label so UIs and explorers can mark this as a test feed.
    function feedLabel() external pure returns (string memory) {
        return "Coverbit labeled test oracle (simulated mark)";
    }
}
