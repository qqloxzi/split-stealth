import { readFileSync } from 'node:fs';
import solc from 'solc';

export function compile() {
  const name = 'SplitStealth.sol';
  const result = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { [name]: { content: readFileSync(new URL('../contracts/' + name, import.meta.url), 'utf8') } },
    settings: {
      evmVersion: 'cancun',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  })));
  const errors = result.errors?.filter((entry) => entry.severity === 'error');
  if (errors?.length) throw new Error(errors.map((entry) => entry.formattedMessage).join('\n'));
  const artifact = result.contracts[name].SplitStealth;
  return { abi: artifact.abi, bytecode: '0x' + artifact.evm.bytecode.object };
}
