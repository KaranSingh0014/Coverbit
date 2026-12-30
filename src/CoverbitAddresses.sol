// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice BSC testnet (chain id 97) addresses confirmed against
///         https://docs.zama.org/protocol/addresses/testnet/apps
///         and https://docs.zama.org/protocol/solidity-guides/foundry/reference/chains-and-rpc
library CoverbitAddresses {
    uint256 internal constant BSC_TESTNET_CHAIN_ID = 97;

    address internal constant WRAPPERS_REGISTRY = 0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43;
    address internal constant CUSDC_MOCK = 0xbD875FBC6048461f703691793049Da082CeF9e78;
    address internal constant USDC_MOCK = 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC;

    address internal constant ACL = 0x9Adac873Ae2f737AF011f0778305Cff0B220ac36;
    address internal constant FHEVM_EXECUTOR = 0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08;
    address internal constant INPUT_VERIFIER = 0xDd378841F0125656b97818d9d371e1027Df4c424;
    address internal constant KMS_VERIFIER = 0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB;
}
