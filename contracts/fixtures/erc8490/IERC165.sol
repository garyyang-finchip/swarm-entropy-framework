// SPDX-License-Identifier: CC0-1.0
// Vendored unchanged from ethereum/ERCs commit 70aee83d1dbde33f42263f0260279782dc0906e1 (2026-12-18), except import paths.
pragma solidity ^0.8.28;

/// @dev ERC-165 standard interface detection.
interface IERC165 {
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
}
