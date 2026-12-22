/**
 * This is not a production server yet!
 * This is only a minimal backend to get started.
 */

import bodyParser from 'body-parser';
import express from 'express';

import * as path from 'path';

import { getCurrentHours } from './bot/date';
// import { SisulBot } from './bot/sisul';
import { KyoboBot } from './kyobo-bot/kyobo';
// import { NtokBot } from './ntok-bot/ntok';
import { RainRadarBot } from './rain-radar/rain-radar-bot';
// import router from './nlp/route';

const app = express();
app.use(bodyParser.json());

app.use('/assets', express.static(path.join(__dirname, 'assets')));

// 한 봇의 처리 안 된 오류가 프로세스(웹사이트 포함)를 죽이지 않도록 기록만 한다
process.on('unhandledRejection', (reason) => {
  console.error(new Date().toLocaleString(), 'unhandledRejection', reason);
});

// 시설 봇 — 더 이상 사용하지 않아 비활성화 (2026-12-22)
// const sisul = new SisulBot(7);
// sisul.start();

// 교보 봇
const kyobo = new KyoboBot();
kyobo.init();

// 강수 레이더 크롤러
const rainRadar = new RainRadarBot();
rainRadar.start();

// 안예은(국립극장) 예매 알림 봇 — 더 이상 사용하지 않아 비활성화
// eslint-disable-next-line no-new
// new NtokBot();

app.get('/', (req, res) => {
  res.send({
    message: 'bot server is ok',
    currentHours: getCurrentHours(),
  });
});

// NLP route
// app.use('/nlp', router);

const port = process.env.PORT || 3333;
const server = app.listen(port, () => {
  console.log(`Listening at http://localhost:${port}`);
});
server.on('error', console.error);