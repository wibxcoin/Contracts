// Minimal `as const` ABIs, copied from packages/contracts/out (abi.test.ts fails on any drift).
// migratorAbi carries the WBX errors too: they bubble out of claim() through WBX.mint.
export const migratorAbi = [
  { type: 'function', name: 'OLD', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'WBX', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'MERKLE_ROOT', inputs: [], outputs: [{ name: '', type: 'bytes32' }], stateMutability: 'view' },
  { type: 'function', name: 'claimed', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  {
    type: 'function',
    name: 'claim',
    inputs: [
      { name: 'cap', type: 'uint256' },
      { name: 'amount', type: 'uint256' },
      { name: 'proof', type: 'bytes32[]' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    name: 'Migrated',
    inputs: [
      { name: 'account', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'totalClaimed', type: 'uint256', indexed: false },
    ],
    anonymous: false,
  },
  { type: 'error', name: 'InvalidProof', inputs: [] },
  { type: 'error', name: 'ZeroAmount', inputs: [] },
  {
    type: 'error',
    name: 'ExceedsCap',
    inputs: [
      { name: 'cap', type: 'uint256' },
      { name: 'claimed', type: 'uint256' },
      { name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'error',
    name: 'AccessControlUnauthorizedAccount',
    inputs: [
      { name: 'account', type: 'address' },
      { name: 'neededRole', type: 'bytes32' },
    ],
  },
  { type: 'error', name: 'AccountBlocked', inputs: [{ name: 'account', type: 'address' }] },
  {
    type: 'error',
    name: 'ERC20ExceededCap',
    inputs: [
      { name: 'increasedSupply', type: 'uint256' },
      { name: 'cap', type: 'uint256' },
    ],
  },
  { type: 'error', name: 'ERC20InvalidReceiver', inputs: [{ name: 'receiver', type: 'address' }] },
] as const;

export const wbxAbi = [
  { type: 'function', name: 'isBlocked', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'balanceOf', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
] as const;
