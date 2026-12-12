// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @notice Mirrors the legacy WBX (OZ 2.x) paths the Migrator touches: SafeMath `sub` is a bare
/// `require(b <= a)`, so failures revert with EMPTY data, like the real token. No tax, no pause.
contract OldWBXMock {
    mapping(address account => uint256) public balanceOf;
    mapping(address owner => mapping(address spender => uint256)) public allowance;
    uint256 public totalSupply;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function mint(address to, uint256 value) external {
        totalSupply += value;
        balanceOf[to] += value;
        emit Transfer(address(0), to, value);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        require(spender != address(0));
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(to != address(0));
        require(value <= balanceOf[msg.sender]);
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        emit Transfer(msg.sender, to, value);
        return true;
    }

    // Same order as OZ 2.x _burnFrom: allowance first, then _burn (supply, balance). No return value.
    function burnFrom(address from, uint256 value) external {
        require(value <= allowance[from][msg.sender]);
        allowance[from][msg.sender] -= value;
        require(from != address(0));
        require(value <= totalSupply);
        totalSupply -= value;
        require(value <= balanceOf[from]);
        balanceOf[from] -= value;
        emit Transfer(from, address(0), value);
        emit Approval(from, msg.sender, allowance[from][msg.sender]);
    }
}
