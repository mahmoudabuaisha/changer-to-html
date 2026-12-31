"""Trains the number reader. Usage: train.py OUT.onnx EPOCHS TEST.npz TRAIN.npz…"""
import pathlib
import sys
import time

import numpy as np
import torch
from torch import nn

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / 'worker'))
from numerals import CHARS, EAST, HEIGHT, decode  # noqa: E402


class Reader(nn.Module):
    def __init__(self):
        super().__init__()
        c = lambda i, o, **k: nn.Sequential(nn.Conv2d(i, o, 3, padding=1, bias=False, **k), nn.BatchNorm2d(o), nn.ReLU())
        self.eyes = nn.Sequential(c(1, 32, stride=2), c(32, 48), c(48, 48), nn.MaxPool2d((2, 1)), c(48, 72), nn.MaxPool2d((2, 1)), c(72, 96),
                                  nn.Conv2d(96, 128, (HEIGHT // 8, 1)), nn.ReLU())
        line = lambda d: nn.Sequential(nn.Conv1d(128, 128, 3, padding=d, dilation=d, bias=False), nn.BatchNorm1d(128), nn.ReLU())
        self.line = nn.ModuleList([line(1), line(2), line(4)])
        self.out = nn.Sequential(nn.Dropout(.1), nn.Conv1d(128, len(CHARS) + 1, 1))

    def forward(self, x):
        x = self.eyes(x).squeeze(2)
        for f in self.line:
            x = x + f(x)
        return self.out(x).transpose(1, 2).softmax(2)


def load(paths):
    out = []
    for p in paths:
        z = np.load(p)
        cuts = np.cumsum(z['widths'] * HEIGHT)[:-1]
        out += [(a.reshape(HEIGHT, -1), [ord(c) for c in l]) for a, l in zip(np.split(z['flat'], cuts), z['labels'].tolist())]
    return out


def batches(data, size, rng):
    order = sorted(range(len(data)), key=lambda i: data[i][0].shape[1] + rng.uniform(0, 12))
    groups = [order[i:i + size] for i in range(0, len(order), size)]
    rng.shuffle(groups)
    for g in groups:
        w = max(data[i][0].shape[1] for i in g)
        x = np.zeros((len(g), 1, HEIGHT, w), np.float32)
        for k, i in enumerate(g):
            x[k, 0, :, :data[i][0].shape[1]] = data[i][0] / 255.
        yield torch.from_numpy(x), [data[i][1] for i in g], torch.tensor([(data[i][0].shape[1] + 1) // 2 for i in g])


def test(net, data):
    """Counts whole numbers, and separately the wrong ones that the reader was sure of."""
    net.eval()
    n = right = sure = wrong = invented = others = 0
    with torch.no_grad():
        for img, want in data:
            got, conf = decode(net(torch.from_numpy(img[None, None].astype(np.float32) / 255))[0].numpy())
            want = ''.join(CHARS[k - 1] for k in want)
            if EAST & set(want):
                n += 1
                right += got == want
                sure += got == want and conf >= .9
                wrong += got != want and conf >= .9
            else:
                others += 1
                invented += bool(EAST & set(got)) and 'x' not in got and conf >= .9
    return f'{n} numbers: right {right / n:.2%}, right and sure {sure / n:.2%}, wrong but sure {wrong / n:.3%}; {others} others: taken for a number {invented / others:.3%}'


def main(out, epochs, held, *paths):
    torch.manual_seed(7)
    rng = np.random.default_rng(7)
    data, held, net = load(paths), load([held]), Reader()
    steps = int(epochs) * (len(data) // 96 + 1)
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3)
    plan = torch.optim.lr_scheduler.OneCycleLR(opt, 4e-3, total_steps=steps)
    ctc = nn.CTCLoss(zero_infinity=True)
    for e in range(int(epochs)):
        net.train()
        start, total = time.time(), 0
        for x, y, w in batches(data, 96, rng):
            p = net(x).clamp_min(1e-8).log().transpose(0, 1)
            loss = ctc(p, torch.tensor([c for l in y for c in l]), w, torch.tensor([len(l) for l in y]))
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 2)
            opt.step()
            plan.step()
            total += loss.item()
        print(e + 1, f'{total * 96 / len(data):.4f}', f'{time.time() - start:.0f}s', test(net, held[:1500]), flush=True)
        save(net, out)
    print('all', test(net, held))


def save(net, out):
    net.eval()
    torch.onnx.export(net, torch.zeros(1, 1, HEIGHT, 96), out, input_names=['x'], output_names=['p'], dynamic_axes={'x': {3: 'w'}, 'p': {1: 't'}}, dynamo=False)


if __name__ == '__main__':
    main(*sys.argv[1:])
