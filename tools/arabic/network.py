"""PaddleOCR's reader as a torch network. It runs the ONNX graph itself, so the weights can be trained and written back."""
import numpy as np
import onnx
import torch
import torch.nn.functional as F
from onnx import numpy_helper


class Network(torch.nn.Module):
    def __init__(self, path):
        super().__init__()
        self.model = onnx.load(path)
        graph = self.model.graph
        fixed = {i.name: numpy_helper.to_array(i) for i in graph.initializer}
        alias, self.nodes = {}, []
        for n in graph.node:
            if n.op_type == 'Constant':
                fixed[n.output[0]] = numpy_helper.to_array(n.attribute[0].t)
            elif n.op_type == 'Identity':
                alias[n.output[0]] = alias.get(n.input[0], n.input[0])
            else:
                self.nodes.append((n.op_type, [alias.get(i, i) for i in n.input], n.output[0],
                                   {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}))
        self.input = graph.input[0].name
        self.output = alias.get(graph.output[0].name, graph.output[0].name)
        self.names, self.weights = {}, torch.nn.ParameterDict()
        for op, inputs, _, _ in self.nodes:
            for k, i in enumerate(inputs):
                statistics = op == 'BatchNormalization' and k > 2
                if i in fixed and i not in self.names and fixed[i].dtype == np.float32 and fixed[i].size > 1 and not statistics:
                    self.names[i] = f'p{len(self.names)}'
                    self.weights[self.names[i]] = torch.nn.Parameter(torch.tensor(fixed[i].copy()))
        self.fixed = {k: torch.tensor(np.array(v)) for k, v in fixed.items() if k not in self.names}

    def forward(self, x, logits=False):
        known = {self.input: x}
        for op, inputs, output, a in self.nodes:
            i = [known[k] if k in known else self.weights[self.names[k]] if k in self.names else self.fixed[k] for k in inputs if k]
            known[output] = i[0] if logits and output == self.output else run(op, i, a)
        return known[self.output]

    def save(self, path):
        new = {k: numpy_helper.from_array(self.weights[n].detach().numpy().astype(np.float32), k) for k, n in self.names.items()}
        model = onnx.ModelProto()
        model.CopyFrom(self.model)
        for i in model.graph.initializer:
            if i.name in new:
                i.CopyFrom(new[i.name])
        for n in model.graph.node:
            if n.op_type == 'Constant' and n.output[0] in new:
                n.attribute[0].t.CopyFrom(new[n.output[0]])
        onnx.save(model, path)


SIMPLE = {
    'Add': lambda a, b: a + b, 'Sub': lambda a, b: a - b, 'Mul': lambda a, b: a * b, 'Div': lambda a, b: a / b,
    'Pow': lambda a, b: a ** b, 'MatMul': lambda a, b: a @ b, 'Sqrt': torch.sqrt, 'Relu': torch.relu, 'Sigmoid': torch.sigmoid,
    'Shape': lambda a: torch.tensor(a.shape), 'GlobalAveragePool': lambda a: a.mean((2, 3), keepdim=True),
}


def run(op, i, a):
    """Only the operations this one reader uses."""
    x = i[0]
    if op in SIMPLE:
        return SIMPLE[op](*i)
    if op == 'Conv':
        assert a['pads'][:2] == a['pads'][2:]
        return F.conv2d(x, i[1], i[2] if len(i) > 2 else None, a.get('strides', 1), a['pads'][:2], a.get('dilations', 1), a.get('group', 1))
    if op == 'BatchNormalization':
        return F.batch_norm(x, i[3], i[4], i[1], i[2], False, eps=a.get('epsilon', 1e-5))
    if op == 'HardSigmoid':
        return (x * a.get('alpha', .2) + a.get('beta', .5)).clamp(0, 1)
    if op == 'Softmax':
        return x.softmax(a.get('axis', -1))
    if op == 'Reshape':
        return x.reshape([x.shape[k] if int(n) == 0 else int(n) for k, n in enumerate(i[1])])
    if op == 'Transpose':
        return x.permute(a['perm'])
    if op == 'ReduceMean':
        return x.mean(a['axes'], keepdim=bool(a.get('keepdims', 1)))
    if op == 'AveragePool':
        return F.avg_pool2d(x, a['kernel_shape'], a['strides'], a.get('pads', [0, 0])[:2])
    if op == 'Squeeze':
        return x.squeeze(tuple(a['axes']) if 'axes' in a else tuple(int(n) for n in i[1]))
    if op == 'Unsqueeze':
        for n in sorted(a['axes'] if 'axes' in a else [int(n) for n in i[1]]):
            x = x.unsqueeze(n)
        return x
    if op == 'Concat':
        return torch.cat(i, a['axis'])
    if op == 'Slice':
        starts, ends, axes = (a['starts'], a['ends'], a['axes']) if len(i) == 1 else ([int(n) for n in k] for k in i[1:4])
        for start, end, axis in zip(starts, ends, axes):
            x = x[tuple([slice(None)] * axis + [slice(start, end if end < 2 ** 30 else None)])]
        return x
    raise ValueError(op)
