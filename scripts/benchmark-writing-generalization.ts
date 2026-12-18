import { launch } from './writing-benchmark/runner';
const [suite='fresh',filter='ALL',repeat='1']=process.argv.slice(2); launch(suite,filter,repeat);
