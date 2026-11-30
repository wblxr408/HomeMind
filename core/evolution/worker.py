"""Bounded expression evaluator. This module also runs inside an offline Docker container."""
import ast
import json
import sys


def compile_rule(source):
    if not isinstance(source, str) or not 0 < len(source) <= 4096:
        raise ValueError("A reminder expression must contain 1–4096 characters")
    try:
        tree = ast.parse(source, mode="eval")
    except (SyntaxError, RecursionError) as exc:
        raise ValueError("Invalid reminder expression") from exc
    if sum(1 for _ in ast.walk(tree)) > 96:
        raise ValueError("Expression exceeds instruction budget")

    def build(n):
        if isinstance(n, ast.Constant) and type(n.value) in (str, int, float, bool):
            if len(str(n.value)) > 160:
                raise ValueError("Oversize constant")
            return ("literal", n.value)
        if (isinstance(n, ast.Subscript) and isinstance(n.value, ast.Name) and n.value.id == "ctx"
                and isinstance(n.slice, ast.Constant) and isinstance(n.slice.value, str)):
            return ("get", n.slice.value)
        if isinstance(n, ast.IfExp):
            return ("if", build(n.test), build(n.body), build(n.orelse))
        if isinstance(n, ast.Compare) and len(n.ops) == 1 and isinstance(n.ops[0], (ast.Eq, ast.NotEq)):
            return ("eq" if isinstance(n.ops[0], ast.Eq) else "ne", build(n.left), build(n.comparators[0]))
        raise ValueError("Only constant reminders, context lookups, comparisons and conditional choices are permitted")
    return build(tree.body)


def interpret(rule, ctx):
    op, *args = rule
    if op == "literal":
        return args[0]
    if op == "get":
        return ctx.get(args[0])
    if op == "if":
        return interpret(args[1] if interpret(args[0], ctx) else args[2], ctx)
    left, right = (interpret(a, ctx) for a in args)
    return left == right if op == "eq" else left != right


def execute(source, contexts):
    rule = compile_rule(source)
    outputs = [interpret(rule, ctx) for ctx in contexts]
    if any(not isinstance(a, str) or not 1 <= len(a) <= 160 for a in outputs):
        raise ValueError("A candidate must return a named reminder for each example")
    return outputs


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        request = json.load(f)
    print(json.dumps(execute(request["source"], request["contexts"])))

