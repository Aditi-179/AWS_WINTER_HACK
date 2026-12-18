FROM public.ecr.aws/lambda/python:3.11

# Install lean runtime dependencies (ortools + pydantic)
COPY requirements.txt ${LAMBDA_TASK_ROOT}/
RUN pip install --no-cache-dir -r ${LAMBDA_TASK_ROOT}/requirements.txt

# Copy solver_lambda source files into /var/task
COPY __init__.py models.py data_generator.py delta.py verifier.py solver.py handler.py ${LAMBDA_TASK_ROOT}/

CMD ["handler.lambda_handler"]
