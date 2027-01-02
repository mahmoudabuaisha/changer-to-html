"""Trains PaddleOCR's Arabic reader further on our own pictures.

Usage: train.py START.onnx DICT.yml OUT.onnx MINUTES TEST.npz TRAIN.npz…
"""
import math
import pathlib
import random
import sys
import time

import numpy as np
import torch
import yaml

from network import Network

HEIGHT = 48


def load(path, index):
    z = np.load(path)
    cuts = np.cumsum(z['widths'] * HEIGHT)[:-1]
    for a, label in zip(np.split(z['flat'], cuts), z['labels'].tolist()):
        if len(a) <= 448 * HEIGHT and all(c in index for c in label):
            yield a.reshape(HEIGHT, -1), [index[c] for c in label]


def batch(items, least=0):
    w = max(least, math.ceil(max(a.shape[1] for a, _ in items) / 64) * 64)  # few widths, or torch keeps memory for each
    x = np.zeros((len(items), 3, HEIGHT, w), np.float32)
    for k, (a, _) in enumerate(items):
        x[k, :, :, :a.shape[1]] = (a / 255. - .5) / .5
    return torch.from_numpy(x)


def read(p):
    ids = p.argmax(1)
    return [int(k) for i, k in enumerate(ids) if k and (i == 0 or ids[i - 1] != k)]


def test(net, data):
    right = letters = wrong = 0
    with torch.no_grad():
        for a, want in data:
            got = read(net(batch([(a, want)], 320))[0])
            right += got == want
            row = list(range(len(want) + 1))
            for i, c in enumerate(got):
                new = [i + 1]
                for j, d in enumerate(want):
                    new.append(min(row[j + 1] + 1, new[j] + 1, row[j] + (c != d)))
                row = new
            wrong += row[-1]
            letters += len(want)
    return f'whole lines {right / len(data):.1%}, letters {1 - wrong / letters:.2%}'


def main(start, words, out, minutes, held, *train):
    chars = [''] + yaml.safe_load(pathlib.Path(words).read_text('utf-8'))['PostProcess']['character_dict'] + [' ']
    index = {c: i for i, c in enumerate(chars) if c}
    net, rng = Network(start), random.Random(1)
    check = list(load(held, index))[:700]
    print('before:', test(net, check), flush=True)
    data = [d for p in train for d in load(p, index)]
    print(len(data), 'pictures', flush=True)
    opt = torch.optim.AdamW(net.parameters(), lr=4e-4, weight_decay=1e-3)
    mean = {k: v.detach().clone() for k, v in net.named_parameters()}
    began, limit, step, total = time.time(), float(minutes) * 60, 0, 0.
    while time.time() - began < limit:
        order = sorted(range(len(data)), key=lambda i: data[i][0].shape[1] + rng.uniform(0, 30))
        groups = [order[i:i + 24] for i in range(0, len(order), 24)]
        rng.shuffle(groups)
        for g in groups:
            part = (time.time() - began) / limit
            if part >= 1:
                break
            for q in opt.param_groups:
                q['lr'] = 4e-4 * min(1, step / 100) * (.03 + .97 * (1 + math.cos(math.pi * part)) / 2)
            items = [data[i] for i in g]
            # The tool pads short words to 320, which the reader must know as well.
            p = net(batch(items, 320 if rng.random() < .3 else 0), logits=True).log_softmax(2).transpose(0, 1)
            seen = torch.full((len(g),), p.shape[0])
            loss = torch.nn.functional.ctc_loss(p, torch.tensor([c for _, t in items for c in t]), seen, torch.tensor([len(t) for _, t in items]), zero_infinity=True)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 2)
            opt.step()
            step, total = step + 1, total + float(loss.detach())
            keep = min(.998, step / (step + 20))
            with torch.no_grad():
                for k, v in net.named_parameters():
                    mean[k].mul_(keep).add_(v, alpha=1 - keep)
            if step % 100 == 0:
                print(f'{part:.0%} step {step} loss {total / 100:.3f}', flush=True)
                total = 0.
    with torch.no_grad():
        for k, v in net.named_parameters():
            v.copy_(mean[k])
    print('after:', test(net, check), flush=True)
    net.save(out)


if __name__ == '__main__':
    main(*sys.argv[1:])
