import { launch } from './writing-benchmark/runner';
const [filter='ALL',repeat='1']=process.argv.slice(2); launch('global',filter,repeat);
