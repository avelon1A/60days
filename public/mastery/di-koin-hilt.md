## What dependency injection is

A **dependency** is anything a class needs to do its job: an API client, a database, a clock. **Dependency injection (DI)** means the class does not build those things itself. Someone else hands them in.

```kotlin
// Without DI: the repository builds its own API. Hard to test, hard to change.
class UserRepository {
    private val api = RetrofitUserApi()
}

// With constructor injection: the API is passed in.
class UserRepository(private val api: UserApi)

// In a test, hand in a fake.
val repo = UserRepository(FakeUserApi())
```

Constructor injection is the core idea. A DI library only automates *who* creates the objects and *how long* they live.

> **Interview:** "Why use DI?" Testability (swap in fakes), loose coupling (depend on interfaces), and one place that decides object lifetimes.

## The dependency graph

In a real app, dependencies form a graph:

```text
UserViewModel → UserRepository → UserApi → Retrofit → OkHttpClient
                               → UserDao → AppDatabase
```

A DI library builds this graph for you and decides what to share:

- **Singleton:** one instance for the whole app (Retrofit, the database).
- **Scoped:** one per screen, ViewModel or other lifetime.
- **Factory:** a new instance every time it's asked for.

## Dagger Hilt

Hilt is Google's DI library for Android, built on **Dagger**. You describe the graph with **annotations**, and the compiler (KSP or kapt) **generates the wiring code** at build time.

```kotlin
@HiltAndroidApp
class App : Application()

@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {
    @Provides @Singleton
    fun retrofit(): Retrofit = Retrofit.Builder().baseUrl(BASE_URL).build()

    @Provides
    fun userApi(retrofit: Retrofit): UserApi = retrofit.create(UserApi::class.java)
}

class UserRepository @Inject constructor(private val api: UserApi)

@HiltViewModel
class UserViewModel @Inject constructor(private val repo: UserRepository) : ViewModel()

@AndroidEntryPoint
class MainActivity : ComponentActivity()
// In Compose: val vm: UserViewModel = hiltViewModel()
```

- `@Inject constructor` tells Hilt how to build your own classes.
- `@Module` + `@Provides` (or `@Binds` for interfaces) covers things you can't annotate, like Retrofit.
- `@InstallIn` picks the component, which sets the lifetime: `SingletonComponent`, `ActivityComponent`, `ViewModelComponent` and more.

**Missing dependency?** The build fails:

```text
error: [Dagger/MissingBinding] UserApi cannot be provided without an @Provides-annotated method.
```

You find the mistake before the app runs. The cost is slower builds (code generation) and more setup.

## Koin

Koin is a lightweight DI library written in Kotlin. You describe the graph with a **Kotlin DSL**. There's **no code generation** by default: Koin resolves dependencies **at runtime**.

```kotlin
val appModule = module {
    single { Retrofit.Builder().baseUrl(BASE_URL).build() }
    single { get<Retrofit>().create(UserApi::class.java) }
    singleOf(::UserRepository)
    viewModelOf(::UserViewModel)
}

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        startKoin {
            androidContext(this@App)
            modules(appModule)
        }
    }
}
// In Compose: val vm: UserViewModel = koinViewModel()
```

- `single` = one shared instance; `factory` = new each time; `viewModel` / `viewModelOf` = a ViewModel.
- `get()` asks Koin for a dependency; `singleOf(::Class)` wires the constructor for you.

**Missing dependency?** The app builds fine, then crashes when that object is first requested, with a `NoDefinitionFoundException`. Catch most of these in a unit test:

```kotlin
class ModuleCheckTest {
    @Test fun verifyAppModule() = appModule.verify()
}
```

`verify()` comes from `koin-test`. Android types it can't see, like `Context`, are listed with `extraTypes`.

Koin also offers an optional **annotations + KSP** mode that checks definitions at compile time, at the cost of some build speed.

## Koin vs Hilt

| | Dagger Hilt | Koin |
|---|---|---|
| How you wire | Annotations, generated code | Kotlin DSL, no codegen by default |
| Missing dependency | Build fails | Runtime crash (or a verify test) |
| Build speed | Slower (annotation processing) | Faster |
| Setup and boilerplate | More | Less |
| Runtime cost | Very low, plain generated calls | Small lookup cost at startup and injection |
| Multiplatform | Android only | Kotlin Multiplatform |
| Jetpack integration | Deep (ViewModel, WorkManager, Navigation) | Good, via Koin Android libraries |
| Backed by | Google | Community, with Kotzilla |

## Which one to pick

- **Pick Hilt** for large, Android-only apps and big teams, where compile-time safety and Google's Jetpack support matter most.
- **Pick Koin** for smaller apps, fast iteration, or code shared with Kotlin Multiplatform.
- **Either way**, write classes with constructor injection. Then the library is a detail you can swap later.

## Interview questions

**Q: What's the difference between Dagger and Hilt?**
Hilt is built on Dagger. It adds standard components and scopes for Android (Application, Activity, ViewModel, and so on) and annotations like `@AndroidEntryPoint`, so you write far less Dagger setup.

**Q: Is Koin a service locator or DI?**
Under the hood Koin resolves objects from a registry, which is the service locator pattern. If you only use constructor injection in your own classes, and call `get()` only inside modules, your classes stay DI-style and easy to test.

**Q: When does each library report a missing dependency?**
Hilt: at compile time, the build fails. Koin: at runtime, when the object is requested, unless a `verify()` test or Koin's compile-time annotations catch it first.

**Q: `@Provides` vs `@Binds`?**
`@Provides` is a function that builds an object (for third-party classes like Retrofit). `@Binds` is an abstract function that maps an interface to its implementation; it generates less code.

**Q: `single` vs `factory` in Koin?**
`single` creates one instance and reuses it. `factory` creates a new instance every time it is requested.
