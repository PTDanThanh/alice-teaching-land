import {replay} from './writing-benchmark/optimization';
const [input,output]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: benchmark-writing-replay.ts INPUT OUTPUT');
console.log(JSON.stringify(replay(input,output).summary,null,2));
