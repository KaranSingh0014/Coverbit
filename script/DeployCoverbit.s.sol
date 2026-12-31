// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {CoverbitMarkOracle} from "../src/CoverbitMarkOracle.sol";
import {CoverbitBook} from "../src/CoverbitBook.sol";

/// @notice Deploy the labeled test oracle and CoverbitBook.
///         Requires PRIVATE_KEY. Does not run without a funded BSC testnet key.
contract DeployCoverbit is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address keeper = vm.addr(pk);
        bytes32 marketId = keccak256("BNB-USD-TEST");
        uint64 initialMark = uint64(vm.envOr("COVERBIT_INITIAL_MARK", uint256(600)));

        vm.startBroadcast(pk);
        CoverbitMarkOracle oracle = new CoverbitMarkOracle(marketId, keeper, initialMark);
        CoverbitBook book = new CoverbitBook(oracle);
        vm.stopBroadcast();

        console.log("CoverbitMarkOracle", address(oracle));
        console.log("CoverbitBook", address(book));
        console.log("marketId");
        console.logBytes32(marketId);
        console.log("simulated mark", initialMark);
        console.log("Verify on https://testnet.bscscan.com before publishing addresses.");
        console.log("Set VITE_COVERBIT_ORACLE and VITE_COVERBIT_BOOK, or fill web/public/coverbit.config.json.");
        console.log("Do not commit PRIVATE_KEY.");
        console.log("Do not invent addresses if this script did not broadcast.");
    }
}
