## The networking stack

On Android, a network call usually goes through three pieces:

- **Retrofit** turns a Kotlin interface into HTTP calls.
- **OkHttp** sends the request and receives the reply (Retrofit uses it underneath).
- A **converter** (kotlinx.serialization or Moshi) turns the JSON reply into Kotlin objects.

```kotlin
interface UserApi {
    @GET("users/{id}")
    suspend fun getUser(@Path("id") id: String): UserDto
}
```

With a `suspend` function that returns the body type directly, Retrofit **throws** when something goes wrong. That's convenient, but it means every caller has to deal with exceptions.

## Three ways a call fails

| What happened | What is thrown | Examples |
|---|---|---|
| No connection or timeout | `IOException` | `UnknownHostException`, `SocketTimeoutException` |
| 4xx or 5xx status | `HttpException` (Retrofit) | 401, 404, 500, 503; `e.code()` gives the status |
| Broken or unexpected JSON | A parsing exception | `SerializationException` (kotlinx), `JsonDataException` (Moshi) |

> **Note:** `HttpException` is not an `IOException`, so you need to catch both.

## Wrap calls in a sealed result

Don't let exceptions reach your screens. Wrap each call in one function that turns every failure into a typed value:

```kotlin
sealed interface NetworkResult<out T> {
    data class Success<T>(val data: T) : NetworkResult<T>
    data class HttpError(val code: Int) : NetworkResult<Nothing>
    data object NoInternet : NetworkResult<Nothing>
    data class Unknown(val error: Throwable) : NetworkResult<Nothing>
}

suspend fun <T> safeCall(block: suspend () -> T): NetworkResult<T> =
    try {
        NetworkResult.Success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: IOException) {
        NetworkResult.NoInternet
    } catch (e: HttpException) {
        NetworkResult.HttpError(e.code())
    } catch (e: Exception) {
        NetworkResult.Unknown(e)
    }
```

> **Pitfall:** always **rethrow `CancellationException`**. If you swallow it, a cancelled coroutine (the user left the screen) keeps running and treats cancellation as an error.

The repository then returns `NetworkResult<UserDto>` instead of throwing:

```kotlin
suspend fun getUser(id: String) = safeCall { api.getUser(id) }
```

## Map results to UI states

The ViewModel turns each result into something the user understands:

```kotlin
_uiState.value = when (val r = repo.getUser(id)) {
    is NetworkResult.Success -> UiState.Content(r.data)
    NetworkResult.NoInternet -> UiState.Offline          // show a Retry button
    is NetworkResult.HttpError ->
        if (r.code == 401) UiState.LoggedOut             // go to login
        else UiState.Error("Something went wrong. Try again soon.")
    is NetworkResult.Unknown -> UiState.Error("Something went wrong.")
}
```

## Retry wisely

Some failures are temporary. Retry them a few times with a growing delay (exponential backoff):

```kotlin
suspend fun <T> retrying(times: Int = 3, call: suspend () -> NetworkResult<T>): NetworkResult<T> {
    var result = call()
    repeat(times - 1) { attempt ->
        if (!result.isRetryable()) return result
        delay(1_000L * (1 shl attempt))   // 1 s, 2 s, 4 s...
        result = call()
    }
    return result
}

fun NetworkResult<*>.isRetryable() = when (this) {
    NetworkResult.NoInternet -> true
    is NetworkResult.HttpError -> code >= 500 || code == 429
    else -> false
}
```

- **Retry:** timeouts and connection drops, 5xx server errors, 429 Too Many Requests.
- **Never retry:** other 4xx errors (400, 401, 404). The request itself is wrong, so sending it again won't help.

## Test it with MockWebServer

`MockWebServer` (from OkHttp) runs a **real local HTTP server inside your test**. Point Retrofit at it and queue any response you want. The examples use the OkHttp 4 API (`okhttp3.mockwebserver`).

```kotlin
class UserRepositoryTest {
    private val server = MockWebServer()
    private lateinit var repo: UserRepository

    @Before fun setUp() {
        server.start()
        val api = Retrofit.Builder()
            .baseUrl(server.url("/"))
            .addConverterFactory(Json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(UserApi::class.java)
        repo = UserRepository(api)
    }

    @After fun tearDown() = server.shutdown()

    @Test fun serverError_returnsHttpError() = runTest {
        server.enqueue(MockResponse().setResponseCode(500))
        assertEquals(NetworkResult.HttpError(500), repo.getUser("7"))
    }

    @Test fun droppedConnection_returnsNoInternet() = runTest {
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START))
        assertEquals(NetworkResult.NoInternet, repo.getUser("7"))
    }

    @Test fun brokenJson_returnsUnknown() = runTest {
        server.enqueue(MockResponse().setBody("{ broken"))
        assertTrue(repo.getUser("7") is NetworkResult.Unknown)
    }
}
```

You can also check what your code **sent**, which is useful for headers and auth:

```kotlin
val request = server.takeRequest()
assertEquals("/users/7", request.path)
```

> **Tip:** for **ViewModel** tests you don't need a server at all. Pass in a fake repository that returns `NetworkResult.NoInternet`, then assert that the UI state becomes `UiState.Offline`.

## Interview questions

**Q: What does a Retrofit `suspend` function do on a 404?**
It throws `retrofit2.HttpException`. Only a 2xx response returns the body. If you declare the return type as `Response<T>`, Retrofit doesn't throw on 4xx/5xx and you check `isSuccessful` yourself.

**Q: Why rethrow `CancellationException` in a catch-all?**
Coroutine cancellation is signalled with that exception. Catching it breaks structured concurrency: the coroutine keeps going after its scope was cancelled.

**Q: Which errors should you retry?**
Temporary ones: I/O failures, 5xx errors and 429. Never other 4xx errors, because the request itself is invalid.

**Q: Why MockWebServer instead of mocking the `UserApi` interface?**
It tests the real stack (Retrofit annotations, the converter, OkHttp and your error mapping) against real HTTP responses, including malformed bodies and dropped connections.

**Q: How do you simulate no internet in a test?**
Use `SocketPolicy.DISCONNECT_AT_START` (or a short timeout with a slow response) so OkHttp throws an `IOException`.
