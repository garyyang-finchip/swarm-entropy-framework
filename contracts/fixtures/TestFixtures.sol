// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.28;

import {SAITypes} from "../upstream/erc8447/SAITypes.sol";

/// @dev Minimal ERC-8447 swarm account for tests: binds to one swarm and forwards arbitrary calls so
///      that the account itself is `msg.sender` at the SEF registry.
contract TestSwarmAccount {
    bytes32 private immutable _swarmId;
    address private immutable _registry;
    address private _recovery;

    constructor(bytes32 swarmId_, address registry_, address recovery_) {
        _swarmId = swarmId_;
        _registry = registry_;
        _recovery = recovery_;
    }

    function swarmId() external view returns (bytes32) { return _swarmId; }
    function registry() external view returns (address) { return _registry; }
    function recoveryAddress() external view returns (address) { return _recovery; }

    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly { revert(add(ret, 32), mload(ret)) }
        }
        return ret;
    }
}

/// @dev A registry that reports the ERC-8447 interface and one swarm, and whose reads can be made to
///      revert on demand — to show that a failed read refuses an observation instead of reusing an
///      earlier answer.
contract FlakySwarmRegistry {
    bool public broken;
    bytes32 public constant SWARM = keccak256("flaky.swarm");

    function setBroken(bool b) external { broken = b; }

    function supportsInterface(bytes4 id) external pure returns (bool) { return id == 0x085203a4 || id == 0x01ffc9a7; }

    function getSwarm(bytes32 id) external view returns (SAITypes.Swarm memory s) {
        if (broken) revert("flaky");
        if (id == SWARM) { s.state = SAITypes.LifecycleState.ACTIVE; s.initiator = address(this); }
    }

    function phaseSpecOf(bytes32, uint32) external view returns (SAITypes.PhaseSpec memory p) {
        if (broken) revert("flaky");
        p.boundary = SAITypes.Boundary.GATED;
    }

    function isAuthorized(bytes32, SAITypes.DecisionPoint, address) external view returns (bool) {
        if (broken) revert("flaky");
        return true;
    }

    function memberStatus(bytes32, address) external view returns (SAITypes.MemberStatus, SAITypes.ExitReason) {
        if (broken) revert("flaky");
        return (SAITypes.MemberStatus.ACTIVE, SAITypes.ExitReason.NONE);
    }

    function seatEpochOf(bytes32, address) external view returns (uint256) {
        if (broken) revert("flaky");
        return 0;
    }
}

/// @dev Claims the ERC-8447 interface id but has no swarms: `getSwarm` returns state NONE.
contract EmptySwarmRegistry {
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == 0x085203a4 || id == 0x01ffc9a7; }
    function getSwarm(bytes32) external pure returns (SAITypes.Swarm memory s) { return s; }
}
